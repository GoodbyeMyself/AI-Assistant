/** protection-audit 模块；所属目录：mcp/product-a/src/audit。 */

import { auditReferenceSecret } from "./reference-secret.js";
import { createHmac, randomUUID } from "node:crypto";
import {
    closeSync,
    fsyncSync,
    lstatSync,
    mkdirSync,
    openSync,
    readFileSync,
    readdirSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { ProductAAuthSource } from "../api/auth-source.js";

export const protectionAuditEventSchema = z
    .object({
        event: z.literal("data_protection"),
        tool: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
        policyDigest: z.string().regex(/^[a-f0-9]{64}$/),
        status: z.enum(["processed", "blocked"]),
        removed: z.number().int().min(0).max(50000),
        masked: z.number().int().min(0).max(50000),
        policySnapshot: z
            .object({
                version: z.string().min(1).max(100),
                rules: z
                    .array(
                        z
                            .object({
                                target: z.string().min(1).max(500),
                                action: z.string().min(1).max(100),
                                description: z.string().min(1).max(4000),
                            })
                            .strict(),
                    )
                    .max(100),
            })
            .strict(),
    })
    .strict();
export type ProtectionAuditEvent = z.infer<typeof protectionAuditEventSchema>;
const recordSchema = protectionAuditEventSchema
    .extend({
        id: z.string().uuid(),
        timestamp: z.string().datetime(),
        tenantRef: z.string().regex(/^[a-f0-9]{64}$/),
        actorRef: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict();
const filePattern = /^\d{8}T\d{9}Z-[0-9a-f-]{36}\.json$/;
const dbName = "protection-audit.sqlite";
const cursorSchema = z.object({ timestamp: z.string().datetime(), id: z.string().uuid() }).strict();

/** MCP-owned single-node database; schema migrations are forward-only. */
function openAuditDatabase(directory: string): DatabaseSync {
    const path = join(directory, dbName);
    try {
        const stat = lstatSync(path);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Invalid audit database.");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const db = new DatabaseSync(path);
    try {
        db.exec(
            "PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;",
        );
        db.exec("BEGIN IMMEDIATE");
        const row = db.prepare("PRAGMA user_version").get();
        const version = Number(row?.["user_version"]);
        if (version > 2 || !Number.isInteger(version))
            throw new Error("Unsupported audit schema version.");
        if (version === 0) {
            db.exec(`CREATE TABLE protection_events (
        id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, tool TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('processed','blocked')), record TEXT NOT NULL
      );
      CREATE INDEX protection_events_time ON protection_events(timestamp DESC, id DESC);
      CREATE INDEX protection_events_tool_time ON protection_events(tool, timestamp DESC, id DESC);
      PRAGMA user_version = 1;`);
        }
        if (version < 2) {
            db.exec(`CREATE TABLE protection_access (
        id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, tenant_ref TEXT NOT NULL, actor_ref TEXT NOT NULL
      );
      CREATE INDEX protection_events_tenant_time ON protection_events(json_extract(record, '$.tenantRef'), timestamp DESC, id DESC);
      PRAGMA user_version = 2;`);
        }
        db.exec("COMMIT");
        return db;
    } catch (error) {
        try {
            db.exec("ROLLBACK");
        } catch {
            /* transaction may not have started */
        }
        db.close();
        throw error;
    }
}

/** Check availability before calling the business API, especially before writes. */
export function prepareProtectionAudit(auth: ProductAAuthSource): void {
    const directory = process.env["PRODUCT_A_PROTECTION_AUDIT_DIR"];
    if (!directory && process.env["NODE_ENV"] !== "production") return;
    const secret = directory ? auditReferenceSecret(directory) : undefined;
    const tenant = auth.authInfo?.extra?.["tenantId"];
    const actor = auth.authInfo?.extra?.["subjectId"];
    if (
        !directory ||
        !secret ||
        secret.length < 64 ||
        typeof tenant !== "string" ||
        !tenant ||
        typeof actor !== "string" ||
        !actor
    )
        throw new Error("Protection audit is unavailable.");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink())
        throw new Error("Invalid audit directory.");
    const probe = join(directory, `.probe-${randomUUID()}`);
    const fd = openSync(probe, "wx", 0o600);
    try {
        writeFileSync(fd, "audit-ready", "utf8");
        fsyncSync(fd);
    } finally {
        closeSync(fd);
        unlinkSync(probe);
    }
    openAuditDatabase(directory).close();
}

/** A production call fails closed when its safe audit record cannot be persisted. */
export function persistProtectionAudit(
    event: ProtectionAuditEvent,
    auth: ProductAAuthSource,
): void {
    const directory = process.env["PRODUCT_A_PROTECTION_AUDIT_DIR"];
    if (!directory && process.env["NODE_ENV"] !== "production") return;
    const secret = directory ? auditReferenceSecret(directory) : undefined;
    const tenant = auth.authInfo?.extra?.["tenantId"];
    const actor = auth.authInfo?.extra?.["subjectId"];
    if (
        !directory ||
        !secret ||
        secret.length < 64 ||
        typeof tenant !== "string" ||
        !tenant ||
        typeof actor !== "string" ||
        !actor
    )
        throw new Error("Protection audit is unavailable.");

    /** 提供引用。 */
    const ref = (kind: string, value: string) =>
        createHmac("sha256", secret)
            .update(JSON.stringify([kind, value]))
            .digest("hex");
    const timestamp = new Date().toISOString();
    const id = randomUUID();
    const record = recordSchema.parse({
        ...event,
        id,
        timestamp,
        tenantRef: ref("tenant", tenant),
        actorRef: ref("actor", JSON.stringify([tenant, actor])),
    });
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink())
        throw new Error("Invalid audit directory.");
    const db = openAuditDatabase(directory);
    try {
        db.prepare(
            "INSERT INTO protection_events(id,timestamp,tool,status,record) VALUES(?,?,?,?,?)",
        ).run(id, timestamp, record.tool, record.status, JSON.stringify(record));
    } finally {
        db.close();
    }
}

/** Legacy files remain available to local operators without modifying them. */
export function queryLegacyProtectionAudit(
    directory: string,
    options: { limit: number; before?: string; tool?: string },
) {
    if (
        !Number.isInteger(options.limit) ||
        options.limit < 1 ||
        options.limit > 100 ||
        (options.before !== undefined && !filePattern.test(options.before)) ||
        (options.tool !== undefined && !/^[a-z][a-z0-9_]{0,63}$/.test(options.tool))
    )
        throw new Error("Invalid audit query.");
    if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink())
        throw new Error("Invalid audit directory.");
    const entries = readdirSync(directory);
    if (entries.length > 100000)
        throw new Error("Audit capacity exceeded; archive records before querying.");
    const names = entries
        .filter((name) => filePattern.test(name) && (!options.before || name < options.before))
        .sort()
        .reverse();
    const items = [];
    let cursor: string | undefined;
    for (const name of names) {
        const path = join(directory, name);
        const stat = lstatSync(path);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096)
            throw new Error("Invalid audit record.");
        const record = recordSchema.parse(JSON.parse(readFileSync(path, "utf8")) as unknown);
        if (options.tool && record.tool !== options.tool) continue;
        if (items.length === options.limit) break;
        items.push(record);
        cursor = name;
    }
    return { items, nextCursor: items.length === options.limit ? cursor : undefined };
}

/** Bounded local operator query using indexed, parameterized keyset pagination. */
export function queryProtectionAudit(
    directory: string,
    options: {
        limit: number;
        before?: string;
        tool?: string;
        status?: "processed" | "blocked";
        from?: string;
        to?: string;
        tenantRef?: string;
    },
) {
    if (
        !Number.isInteger(options.limit) ||
        options.limit < 1 ||
        options.limit > 100 ||
        (options.tool !== undefined && !/^[a-z][a-z0-9_]{0,63}$/.test(options.tool)) ||
        (options.status !== undefined && !["processed", "blocked"].includes(options.status)) ||
        (options.tenantRef !== undefined && !/^[a-f0-9]{64}$/.test(options.tenantRef)) ||
        (options.from !== undefined && !z.string().datetime().safeParse(options.from).success) ||
        (options.to !== undefined && !z.string().datetime().safeParse(options.to).success) ||
        (options.from !== undefined && options.to !== undefined && options.from > options.to)
    )
        throw new Error("Invalid audit query.");
    let cursor: z.infer<typeof cursorSchema> | undefined;
    if (options.before !== undefined) {
        if (options.before.length > 256 || !/^[A-Za-z0-9_-]+$/.test(options.before))
            throw new Error("Invalid audit cursor.");
        cursor = cursorSchema.parse(
            JSON.parse(Buffer.from(options.before, "base64url").toString("utf8")) as unknown,
        );
    }
    if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink())
        throw new Error("Invalid audit directory.");
    const dbPath = join(directory, dbName);
    if (!lstatSync(dbPath).isFile() || lstatSync(dbPath).isSymbolicLink())
        throw new Error("Invalid audit database.");
    const db = openAuditDatabase(directory);
    try {
        const rows = db
            .prepare(
                `SELECT record FROM protection_events WHERE
      (? IS NULL OR json_extract(record, '$.tenantRef') = ?) AND (? IS NULL OR tool = ?) AND (? IS NULL OR status = ?) AND
      (? IS NULL OR timestamp >= ?) AND (? IS NULL OR timestamp <= ?) AND
      (? IS NULL OR timestamp < ? OR (timestamp = ? AND id < ?))
      ORDER BY timestamp DESC, id DESC LIMIT ?`,
            )
            .all(
                options.tenantRef ?? null,
                options.tenantRef ?? null,
                options.tool ?? null,
                options.tool ?? null,
                options.status ?? null,
                options.status ?? null,
                options.from ?? null,
                options.from ?? null,
                options.to ?? null,
                options.to ?? null,
                cursor?.timestamp ?? null,
                cursor?.timestamp ?? null,
                cursor?.timestamp ?? null,
                cursor?.id ?? null,
                options.limit + 1,
            );
        const items = rows
            .slice(0, options.limit)
            .map((row) => recordSchema.parse(JSON.parse(String(row["record"])) as unknown));
        const last = items.at(-1);
        const nextCursor =
            rows.length > options.limit && last
                ? Buffer.from(JSON.stringify({ timestamp: last.timestamp, id: last.id })).toString(
                      "base64url",
                  )
                : undefined;
        return { items, nextCursor };
    } finally {
        db.close();
    }
}

/** 记录防护审计访问。 */
export function recordProtectionAuditAccess(
    directory: string,
    tenantRef: string,
    actorRef: string,
): void {
    if (!/^[a-f0-9]{64}$/.test(tenantRef) || !/^[a-f0-9]{64}$/.test(actorRef))
        throw new Error("Invalid audit identity.");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink())
        throw new Error("Invalid audit directory.");
    const db = openAuditDatabase(directory);
    try {
        db.prepare(
            "INSERT INTO protection_access(id,timestamp,tenant_ref,actor_ref) VALUES(?,?,?,?)",
        ).run(randomUUID(), new Date().toISOString(), tenantRef, actorRef);
    } finally {
        db.close();
    }
}
