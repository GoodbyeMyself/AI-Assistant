/**
 * 数据脱敏审计持久化与查询：SQLite 主存储、历史 JSON 文件只读兼容，
 * 租户/操作者以 HMAC 引用匿名化，不写入明文身份。
 */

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
import type { GovernanceAuthSource } from "../api/auth-source.js";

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

/** 打开单节点 SQLite；schema 迁移仅向前兼容，user_version 最高为 3。 */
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
        if (version > 3 || !Number.isInteger(version))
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
        // 新 outbox 独立起算，旧记录不参与平台同步。
        if (version < 3) {
            db.exec(`CREATE TABLE platform_audit_source (
                singleton INTEGER PRIMARY KEY CHECK(singleton = 1), instance_id TEXT NOT NULL
            );
            CREATE TABLE platform_audit_outbox (
                sequence INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL
            );
            PRAGMA user_version = 3;`);
            db.prepare("INSERT INTO platform_audit_source VALUES(1, ?)").run(randomUUID());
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

/** 调用业务 API 前探测审计目录与密钥可用性（写操作尤其需要先通过）。 */
export function prepareProtectionAudit(auth: GovernanceAuthSource): void {
    const directory = process.env["GOVERNANCE_PROTECTION_AUDIT_DIR"];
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

/** 生产环境若无法写入安全审计记录则 fail-closed（抛出错误）。 */
export function persistProtectionAudit(
    event: ProtectionAuditEvent,
    auth: GovernanceAuthSource,
): void {
    const directory = process.env["GOVERNANCE_PROTECTION_AUDIT_DIR"];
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

    /** 对 tenant / actor 做 HMAC 匿名引用。 */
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
        // 处理记录和事件必须一起持久化，平台恢复后可按序号补采。
        db.exec("BEGIN IMMEDIATE");
        db.prepare(
            "INSERT INTO protection_events(id,timestamp,tool,status,record) VALUES(?,?,?,?,?)",
        ).run(id, timestamp, record.tool, record.status, JSON.stringify(record));
        const callRef = z.string().uuid().safeParse(auth.auditCallRef);
        // 规则快照仅包含策略定义；超限时保留处理摘要。
        const envelope = {
            version: 1,
            eventId: id,
            occurredAt: timestamp,
            ...(callRef.success ? { callRef: callRef.data } : {}),
            toolName: record.tool,
            status: record.status,
            policyDigest: record.policyDigest,
            removedCount: record.removed,
            maskedCount: record.masked,
            snapshotStatus: "present",
            policySnapshot: record.policySnapshot,
        };
        const serialized = JSON.stringify(envelope);
        const summary = { ...envelope, snapshotStatus: "missing", policySnapshot: undefined };
        // 预留来源 ID、序号和分页结构的字节开销。
        db.prepare("INSERT INTO platform_audit_outbox(event) VALUES(?)").run(
            Buffer.byteLength(serialized) <= 16000 ? serialized : JSON.stringify(summary),
        );
        db.exec("COMMIT");
    } finally {
        db.close();
    }
}

/** 按持久序号读取完整事件，读取不会删除或确认事件。 */
export function readPlatformAuditPage(directory: string, afterSequence: number, limit: number) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Invalid audit directory.");
    const db = openAuditDatabase(directory);
    try {
        // 分页和积压统计须读取同一个 SQLite 快照。
        db.exec("BEGIN");
        const source = db.prepare("SELECT instance_id FROM platform_audit_source").get();
        const sourceInstanceId = z.string().uuid().parse(source?.["instance_id"]);
        const events = db
            .prepare(
                "SELECT sequence, event FROM platform_audit_outbox WHERE sequence > ? ORDER BY sequence LIMIT ?",
            )
            .all(afterSequence, limit)
            .map((row) => ({
                ...(JSON.parse(z.string().parse(row["event"])) as Record<string, unknown>),
                sourceInstanceId,
                sequence: z
                    .number()
                    .int()
                    .max(Number.MAX_SAFE_INTEGER)
                    .positive()
                    .parse(row["sequence"]),
            }));
        let bytes = 256;
        const page = events.filter((event) => {
            bytes += Buffer.byteLength(JSON.stringify(event)) + 1;
            return bytes <= 256 * 1024;
        });
        const nextSequence = page.at(-1)?.sequence ?? afterSequence;
        const pending = db
            .prepare(
                `
            SELECT count(*) AS count, min(json_extract(event, '$.occurredAt')) AS oldest
            FROM platform_audit_outbox WHERE sequence > ?
        `,
            )
            .get(nextSequence);
        const count = z
            .number()
            .int()
            .min(0)
            .max(Number.MAX_SAFE_INTEGER)
            .parse(pending?.["count"]);
        const oldestAt = z.string().datetime().nullable().parse(pending?.["oldest"]);
        db.exec("COMMIT");
        return { sourceInstanceId, events: page, nextSequence, backlog: { count, oldestAt } };
    } finally {
        db.close();
    }
}

/** 按文件名倒序查询 legacy JSON 审计文件（本地运维，不修改原文件）。 */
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

/** 基于索引与参数化 SQL 的 keyset 分页查询（limit 上限 100）。 */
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
