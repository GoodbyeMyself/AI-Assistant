import { createHmac, randomUUID } from "node:crypto";
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { ProductAAuthSource } from "../api/auth-source.js";

export const protectionAuditEventSchema = z.object({
  event: z.literal("data_protection"), tool: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  policyDigest: z.string().regex(/^[a-f0-9]{64}$/), status: z.enum(["processed", "blocked"]),
  removed: z.number().int().min(0).max(50000), masked: z.number().int().min(0).max(50000),
}).strict();
export type ProtectionAuditEvent = z.infer<typeof protectionAuditEventSchema>;
const recordSchema = protectionAuditEventSchema.extend({
  id: z.string().uuid(), timestamp: z.string().datetime(),
  tenantRef: z.string().regex(/^[a-f0-9]{64}$/), actorRef: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const filePattern = /^\d{8}T\d{9}Z-[0-9a-f-]{36}\.json$/;

/** Check availability before calling the business API, especially before writes. */
export function prepareProtectionAudit(auth: ProductAAuthSource): void {
  const directory = process.env["PRODUCT_A_PROTECTION_AUDIT_DIR"];
  if (!directory && process.env["NODE_ENV"] !== "production") return;
  const secret = process.env["PRODUCT_A_MCP_DELEGATION_SECRET"];
  const tenant = auth.authInfo?.extra?.["tenantId"];
  const actor = auth.authInfo?.extra?.["subjectId"];
  if (!directory || !secret || secret.length < 64 || typeof tenant !== "string" || !tenant || typeof actor !== "string" || !actor)
    throw new Error("Protection audit is unavailable.");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink()) throw new Error("Invalid audit directory.");
  const probe = join(directory, `.probe-${randomUUID()}`);
  const fd = openSync(probe, "wx", 0o600);
  try { writeFileSync(fd, "audit-ready", "utf8"); fsyncSync(fd); }
  finally { closeSync(fd); unlinkSync(probe); }
}

/** A production call fails closed when its safe audit record cannot be persisted. */
export function persistProtectionAudit(event: ProtectionAuditEvent, auth: ProductAAuthSource): void {
  const directory = process.env["PRODUCT_A_PROTECTION_AUDIT_DIR"];
  if (!directory && process.env["NODE_ENV"] !== "production") return;
  const secret = process.env["PRODUCT_A_MCP_DELEGATION_SECRET"];
  const tenant = auth.authInfo?.extra?.["tenantId"];
  const actor = auth.authInfo?.extra?.["subjectId"];
  if (!directory || !secret || secret.length < 64 || typeof tenant !== "string" || !tenant || typeof actor !== "string" || !actor)
    throw new Error("Protection audit is unavailable.");
  const ref = (kind: string, value: string) => createHmac("sha256", secret).update(JSON.stringify([kind, value])).digest("hex");
  const timestamp = new Date().toISOString();
  const id = randomUUID();
  const record = recordSchema.parse({ ...event, id, timestamp, tenantRef: ref("tenant", tenant), actorRef: ref("actor", JSON.stringify([tenant, actor])) });
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink()) throw new Error("Invalid audit directory.");
  const filename = `${timestamp.replace(/[-:.]/g, "")}-${id}.json`;
  const temporary = join(directory, `.pending-${id}`);
  const fd = openSync(temporary, "wx", 0o600);
  try { writeFileSync(fd, JSON.stringify(record), "utf8"); fsyncSync(fd); }
  finally { closeSync(fd); }
  renameSync(temporary, join(directory, filename));
}

/** Local operator query: bounded, validated, no request-controlled filesystem paths. */
export function queryProtectionAudit(directory: string, options: { limit: number; before?: string; tool?: string }) {
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100 ||
      (options.before !== undefined && !filePattern.test(options.before)) ||
      (options.tool !== undefined && !/^[a-z][a-z0-9_]{0,63}$/.test(options.tool))) throw new Error("Invalid audit query.");
  if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink()) throw new Error("Invalid audit directory.");
  const entries = readdirSync(directory);
  if (entries.length > 100000) throw new Error("Audit capacity exceeded; archive records before querying.");
  const names = entries.filter((name) => filePattern.test(name) && (!options.before || name < options.before)).sort().reverse();
  const items = [];
  let cursor: string | undefined;
  for (const name of names) {
    const path = join(directory, name);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) throw new Error("Invalid audit record.");
    const record = recordSchema.parse(JSON.parse(readFileSync(path, "utf8")) as unknown);
    if (options.tool && record.tool !== options.tool) continue;
    if (items.length === options.limit) break;
    items.push(record);
    cursor = name;
  }
  return { items, nextCursor: items.length === options.limit ? cursor : undefined };
}
