/** 附件上传、解析与私有存储。 */

import type { Pool } from "pg";
import { randomUUID } from "node:crypto";
import type { AttachmentDto } from "@assistant/contracts";

export interface AttachmentRecord extends AttachmentDto {
    textDigest?: string;
    sessionId: string;
    ownerId: string;
    tenantId: string;
}
export const ATTACHMENT_MIGRATION_V1 = `
CREATE TABLE IF NOT EXISTS assistant.attachments (
  id uuid PRIMARY KEY, session_id uuid NOT NULL REFERENCES assistant.sessions(id),
  owner_id text NOT NULL, tenant_id text NOT NULL, record jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS attachments_owner_idx ON assistant.attachments(tenant_id, owner_id, created_at);
CREATE TABLE IF NOT EXISTS assistant.attachment_run_refs (
  attachment_id uuid NOT NULL REFERENCES assistant.attachments(id),
  run_id uuid NOT NULL REFERENCES assistant.runs(id) ON DELETE CASCADE,
  PRIMARY KEY(attachment_id, run_id)
);
CREATE INDEX IF NOT EXISTS attachment_refs_run_idx ON assistant.attachment_run_refs(run_id);
INSERT INTO assistant.schema_migrations(version) VALUES (2) ON CONFLICT DO NOTHING;
`;

export class AttachmentRepository {
    private readonly records = new Map<string, AttachmentRecord>();

    /** 初始化实例依赖与状态。 */
    constructor(private readonly pool?: Pool) {}

    /** 初始化依赖与当前状态。 */
    async initialize() {
        if (this.pool) await this.pool.query(ATTACHMENT_MIGRATION_V1);
    }

    /** 保存当前状态。 */
    async save(record: AttachmentRecord) {
        if (!this.pool) {
            this.records.set(record.id, structuredClone(record));
            return;
        }
        await this.pool.query(
            `WITH stored AS (INSERT INTO assistant.attachments(id,session_id,owner_id,tenant_id,record,created_at)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET record=excluded.record RETURNING id)
      INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome)
      SELECT $7,$3,$4,$8,id::text,$9 FROM stored`,
            [
                record.id,
                record.sessionId,
                record.ownerId,
                record.tenantId,
                JSON.stringify(record),
                record.createdAt,
                randomUUID(),
                `attachment.${record.status}`,
                record.status,
            ],
        );
    }

    /** 获取当前状态。 */
    async get(id: string): Promise<AttachmentRecord | undefined> {
        if (!this.pool) return this.records.get(id);
        const result = await this.pool.query<{ record: AttachmentRecord }>(
            "SELECT record FROM assistant.attachments WHERE id=$1",
            [id],
        );
        return result.rows[0]?.record;
    }

    /** 列出某用户在某租户下的附件（上限 1001，供配额/清理）。 */
    async forOwner(ownerId: string, tenantId: string): Promise<AttachmentRecord[]> {
        if (!this.pool)
            return [...this.records.values()]
                .filter((r) => r.ownerId === ownerId && r.tenantId === tenantId)
                .slice(0, 1001);
        return (
            await this.pool.query<{ record: AttachmentRecord }>(
                "SELECT record FROM assistant.attachments WHERE owner_id=$1 AND tenant_id=$2 ORDER BY created_at LIMIT 1001",
                [ownerId, tenantId],
            )
        ).rows.map((r) => r.record);
    }

    /** 移除当前状态。 */
    async remove(id: string) {
        if (!this.pool) {
            this.records.delete(id);
            return;
        }
        await this.pool.query("DELETE FROM assistant.attachments WHERE id=$1", [id]);
    }

    /** 写入附件相关审计事件（仅 Postgres）。 */
    async audit(record: AttachmentRecord, action: string) {
        if (!this.pool) return;
        await this.pool.query(
            "INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome) VALUES($1,$2,$3,$4,$5,'success')",
            [randomUUID(), record.ownerId, record.tenantId, `attachment.${action}`, record.id],
        );
    }

    /** 按 id 游标扫描全部附件（后台任务用）。 */
    async *all(): AsyncGenerator<AttachmentRecord> {
        if (!this.pool) {
            yield* [...this.records.values()];
            return;
        }
        let cursor = "00000000-0000-0000-0000-000000000000";
        while (true) {
            const result = await this.pool.query<{ record: AttachmentRecord }>(
                "SELECT record FROM assistant.attachments WHERE id>$1 ORDER BY id LIMIT 100",
                [cursor],
            );
            if (!result.rows.length) break;
            for (const row of result.rows) yield row.record;
            cursor = result.rows.at(-1)!.record.id;
        }
    }
}
