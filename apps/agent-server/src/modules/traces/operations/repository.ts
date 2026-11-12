/** 运行追踪、归档与审计。 */

import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type {
    TraceAlert,
    TraceArchive,
    TraceMetricGroup,
    TraceMetrics,
} from "@assistant/contracts";
import type { TraceRepository } from "../persistence/repository.js";
import { aggregateMetrics } from "../analytics/metrics.js";
import { ServiceError } from "../../../shared/errors.js";
import type { TraceRotationPlan } from "@assistant/contracts";

export interface ArchiveRecord extends TraceArchive {
    tenantId: string;
    actorId: string;
    requestId: string;
    fileHash?: string;
}
export interface RotationJob {
    plan: TraceRotationPlan;
    tenantId: string;
    actorId: string;
    candidates: { id: string; runId: string; fingerprint: string }[];
    after?: { id: string; fingerprint: string }[];
    completed?: number;
}
export class TraceOperationsRepository {
    private readonly archives = new Map<string, ArchiveRecord>();
    private readonly alerts = new Map<string, TraceAlert & { tenantId: string }>();
    private readonly rotations = new Map<string, RotationJob>();

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly traces: TraceRepository,
        private readonly pool?: Pool,
    ) {}

    /** 初始化依赖与当前状态。 */
    async initialize(): Promise<void> {
        if (this.pool)
            await this.pool.query(`
    CREATE TABLE IF NOT EXISTS assistant.trace_archives(id uuid PRIMARY KEY,tenant_id text NOT NULL,actor_id text NOT NULL,request_id uuid NOT NULL,
      created_at text NOT NULL,record jsonb NOT NULL,UNIQUE(tenant_id,actor_id,request_id));
    CREATE INDEX IF NOT EXISTS trace_archives_tenant_idx ON assistant.trace_archives(tenant_id,created_at DESC,id DESC);
    CREATE TABLE IF NOT EXISTS assistant.trace_alerts(id text PRIMARY KEY,tenant_id text NOT NULL,record jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now());
    CREATE INDEX IF NOT EXISTS trace_alerts_tenant_idx ON assistant.trace_alerts(tenant_id,updated_at DESC);
    CREATE INDEX IF NOT EXISTS trace_metric_window_idx ON assistant.trace_spans(started_at,run_id) WHERE record->>'kind' IN ('model','tool');
    CREATE TABLE IF NOT EXISTS assistant.trace_rotation_jobs(id uuid PRIMARY KEY,tenant_id text NOT NULL,actor_id text NOT NULL,record jsonb NOT NULL);
    INSERT INTO assistant.schema_migrations(version) VALUES(5) ON CONFLICT DO NOTHING;`);
    }

    /** 预留归档。 */
    async reserveArchive(record: ArchiveRecord): Promise<ArchiveRecord> {
        if (!this.pool) {
            const previous = [...this.archives.values()].find(
                (r) =>
                    r.tenantId === record.tenantId &&
                    r.actorId === record.actorId &&
                    r.requestId === record.requestId,
            );
            if (previous) return structuredClone(previous);
            this.archives.set(record.id, structuredClone(record));
            return record;
        }
        await this.pool.query(
            `INSERT INTO assistant.trace_archives(id,tenant_id,actor_id,request_id,created_at,record) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(tenant_id,actor_id,request_id) DO NOTHING`,
            [
                record.id,
                record.tenantId,
                record.actorId,
                record.requestId,
                record.createdAt,
                JSON.stringify(record),
            ],
        );
        const result = await this.pool.query<{ record: ArchiveRecord }>(
            "SELECT record FROM assistant.trace_archives WHERE tenant_id=$1 AND actor_id=$2 AND request_id=$3",
            [record.tenantId, record.actorId, record.requestId],
        );
        return result.rows[0]!.record;
    }

    /** 按 id 与租户读取归档记录。 */
    async archive(id: string, tenant: string): Promise<ArchiveRecord | undefined> {
        if (!this.pool) {
            const row = this.archives.get(id);
            return row?.tenantId === tenant ? structuredClone(row) : undefined;
        }
        const result = await this.pool.query<{ record: ArchiveRecord }>(
            "SELECT record FROM assistant.trace_archives WHERE id=$1 AND tenant_id=$2",
            [id, tenant],
        );
        return result.rows[0]?.record;
    }

    /** 保存归档。 */
    async saveArchive(row: ArchiveRecord): Promise<void> {
        if (!this.pool) {
            this.archives.set(row.id, structuredClone(row));
            return;
        }
        await this.pool.query(
            "UPDATE assistant.trace_archives SET record=$2 WHERE id=$1 AND tenant_id=$3",
            [row.id, JSON.stringify(row), row.tenantId],
        );
    }

    /** 列出Archives。 */
    async listArchives(
        tenant: string,
        before?: [string, string],
    ): Promise<{ rows: ArchiveRecord[]; total: number }> {
        if (!this.pool) {
            const visible = [...this.archives.values()].filter((row) => row.tenantId === tenant);
            const rows = visible
                .filter(
                    (r) =>
                        !before ||
                        r.createdAt < before[0] ||
                        (r.createdAt === before[0] && r.id < before[1]),
                )
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
                .slice(0, 11)
                .map((r) => structuredClone(r));
            return { rows, total: visible.length };
        }
        const [result, count] = await Promise.all([
            this.pool.query<{ record: ArchiveRecord }>(
                `SELECT record FROM assistant.trace_archives WHERE tenant_id=$1
      AND ($2::text IS NULL OR (created_at,id)<($2,$3::uuid)) ORDER BY created_at DESC,id DESC LIMIT 11`,
                [tenant, before?.[0] ?? null, before?.[1] ?? null],
            ),
            this.pool.query<{ count: string }>(
                "SELECT count(*) FROM assistant.trace_archives WHERE tenant_id=$1",
                [tenant],
            ),
        ]);
        return { rows: result.rows.map((r) => r.record), total: Number(count.rows[0]?.count ?? 0) };
    }

    /** 统计各 trace 密钥在未 purge 归档中的引用次数。 */
    async archiveKeyReferences(tenant?: string): Promise<Map<string, number>> {
        if (!this.pool) {
            const map = new Map<string, number>();
            for (const r of this.archives.values())
                if (
                    (tenant === undefined || r.tenantId === tenant) &&
                    r.status !== "purged" &&
                    (r.keyId || r.fileHash)
                )
                    map.set(r.keyId ?? "", (map.get(r.keyId ?? "") ?? 0) + 1);
            return map;
        }
        const result = await this.pool.query<{ id: string | null; count: string }>(
            `SELECT record->>'keyId' AS id,count(*) AS count FROM assistant.trace_archives
      WHERE ($1::text IS NULL OR tenant_id=$1) AND record->>'status'<>'purged' AND (record ? 'keyId' OR record ? 'fileHash') GROUP BY 1`,
            [tenant ?? null],
        );
        return new Map(result.rows.map((r) => [r.id ?? "", Number(r.count)]));
    }

    /** 按时间窗聚合 model/tool span 指标（内存或 SQL）。 */
    async metrics(tenant: string, from: string, to: string): Promise<TraceMetrics> {
        if (!this.pool) {
            const all = aggregateMetrics(this.traces.metricSamples(tenant, from, to));
            return { from, to, groups: all.slice(0, 100), truncated: all.length > 100 };
        }
        const result = await this.pool.query<Record<string, unknown>>(
            `WITH samples AS (
      SELECT s.record->>'kind' AS kind,
        CASE WHEN s.record->>'kind'='model' THEN r.record->>'modelConfigVersion'
        ELSE COALESCE((s.record->>'serverId')||'/'||(s.record->>'toolName'),s.record->>'name') END AS name,
        s.record->>'status' AS status,
        CASE WHEN s.record->>'status' NOT IN ('running','unknown') AND s.record->>'finishedAt' IS NOT NULL AND (s.record->>'finishedAt')::timestamptz >= (s.record->>'startedAt')::timestamptz
          THEN EXTRACT(EPOCH FROM ((s.record->>'finishedAt')::timestamptz-(s.record->>'startedAt')::timestamptz))*1000 END AS duration,
        (s.record->'usage'->>'totalTokens')::bigint AS tokens
      FROM assistant.trace_spans s JOIN assistant.trace_runs t ON t.run_id=s.run_id JOIN assistant.runs r ON r.id=s.run_id
      WHERE t.tenant_id=$1 AND s.started_at >= $2 AND s.started_at < $3 AND s.record->>'kind' IN ('model','tool'))
      SELECT kind,name,count(*) AS calls,count(*) FILTER(WHERE status='failed') AS failed,
        count(*) FILTER(WHERE status IN ('unknown','running')) AS unknown,count(*) FILTER(WHERE status='interrupted') AS interrupted,
        count(duration) AS samples,avg(duration) AS mean,percentile_cont(0.5) WITHIN GROUP(ORDER BY duration) AS p50,
        percentile_cont(0.95) WITHIN GROUP(ORDER BY duration) AS p95,max(duration) AS max,
        count(tokens) AS reported,COALESCE(sum(tokens),0) AS tokens
      FROM samples GROUP BY kind,name ORDER BY calls DESC,kind,name LIMIT 101`,
            [tenant, from, to],
        );

        /** 将 SQL 聚合计数字段解析为非负 safe integer。 */
        const count = (v: unknown) => {
            const n = Number(v);
            if (!Number.isSafeInteger(n) || n < 0) throw new Error("Metric count overflow.");
            return n;
        };

        /** SQL 聚合结果中的毫秒时长；null 表示无样本。 */
        const duration = (v: unknown) => (v === null ? null : Number(v));
        const groups: TraceMetricGroup[] = result.rows.slice(0, 100).map((r) => {
            const kind = r["kind"] === "model" ? ("model" as const) : ("tool" as const);
            const name = typeof r["name"] === "string" ? r["name"] : "unknown";
            return {
                key: JSON.stringify([kind, name]),
                kind,
                name,
                calls: count(r["calls"]),
                failed: count(r["failed"]),
                unknown: count(r["unknown"]),
                interrupted: count(r["interrupted"]),
                durationSamples: count(r["samples"]),
                meanMs: duration(r["mean"]),
                p50Ms: duration(r["p50"]),
                p95Ms: duration(r["p95"]),
                maxMs: duration(r["max"]),
                tokenReportedCalls: count(r["reported"]),
                totalTokens: count(r["tokens"]),
            };
        });
        return { from, to, groups, truncated: result.rows.length > 100 };
    }

    /** 告警评估需扫描的租户 id（有 span 或未恢复告警）。 */
    async tenantIds(since: string): Promise<string[]> {
        if (!this.pool)
            return [
                ...new Set([
                    ...this.traces.memoryTenantIds(),
                    ...[...this.alerts.values()]
                        .filter((a) => a.state !== "resolved")
                        .map((a) => a.tenantId),
                ]),
            ];
        const result = await this.pool.query<{ tenant_id: string }>(
            `SELECT t.tenant_id FROM assistant.trace_spans s JOIN assistant.trace_runs t ON t.run_id=s.run_id WHERE s.started_at >= $1
      UNION SELECT tenant_id FROM assistant.trace_alerts WHERE record->>'state'<>'resolved' LIMIT 1001`,
            [since],
        );
        if (result.rows.length > 1000) throw new Error("Alert evaluation tenant budget exceeded.");
        return result.rows.map((r) => r.tenant_id);
    }

    /** 监听Alert。 */
    async observeAlert(
        tenant: string,
        code: string,
        group: string,
        value: number,
        severity: TraceAlert["severity"],
        now: string,
    ): Promise<string> {
        const id = createHash("sha256")
            .update(JSON.stringify([tenant, code, group]))
            .digest("hex");
        const candidate: TraceAlert & { tenantId: string } = {
            id,
            tenantId: tenant,
            code,
            group,
            value,
            severity,
            state: "open",
            firstSeenAt: now,
            lastSeenAt: now,
        };
        if (!this.pool) {
            const old = this.alerts.get(id);
            this.alerts.set(id, {
                ...candidate,
                state: old?.state === "acknowledged" ? "acknowledged" : "open",
                firstSeenAt: old && old.state !== "resolved" ? old.firstSeenAt : now,
            });
            return id;
        }
        await this.pool.query(
            `INSERT INTO assistant.trace_alerts(id,tenant_id,record) VALUES($1,$2,$3)
      ON CONFLICT(id) DO UPDATE SET record=EXCLUDED.record || jsonb_build_object('state',CASE WHEN assistant.trace_alerts.record->>'state'='acknowledged' THEN 'acknowledged' ELSE 'open' END,
      'firstSeenAt',CASE WHEN assistant.trace_alerts.record->>'state'='resolved' THEN EXCLUDED.record->>'firstSeenAt' ELSE assistant.trace_alerts.record->>'firstSeenAt' END),updated_at=now()`,
            [id, tenant, JSON.stringify(candidate)],
        );
        return id;
    }

    /** 列出租户告警并按 open/ack/critical/时间排序。 */
    async alertsFor(tenant: string): Promise<(TraceAlert & { tenantId: string })[]> {
        if (!this.pool)
            return [...this.alerts.values()]
                .filter((a) => a.tenantId === tenant)
                .sort((a, b) => {
                    /** open 优先于 acknowledged，再比严重度与时间。 */
                    const rank = (state: TraceAlert["state"]) =>
                        state === "open" ? 2 : state === "acknowledged" ? 1 : 0;
                    return (
                        rank(b.state) - rank(a.state) ||
                        Number(b.severity === "critical") - Number(a.severity === "critical") ||
                        b.lastSeenAt.localeCompare(a.lastSeenAt)
                    );
                })
                .map((a) => structuredClone(a));
        const result = await this.pool.query<{ record: TraceAlert & { tenantId: string } }>(
            `SELECT record FROM assistant.trace_alerts WHERE tenant_id=$1
       ORDER BY (record->>'state'='open') DESC,(record->>'state'='acknowledged') DESC,(record->>'severity'='critical') DESC,updated_at DESC LIMIT 1001`,
            [tenant],
        );
        return result.rows.map((r) => r.record);
    }

    /** 将告警置为 acknowledged（已恢复则拒绝）。 */
    async acknowledge(tenant: string, id: string): Promise<void> {
        if (!this.pool) {
            const row = this.alerts.get(id);
            if (!row || row.tenantId !== tenant)
                throw new ServiceError("NOT_FOUND", "告警不存在。", 404);
            if (row.state === "resolved")
                throw new ServiceError("ALERT_RESOLVED", "告警已恢复。", 409);
            row.state = "acknowledged";
            return;
        }
        const result = await this.pool.query(
            `UPDATE assistant.trace_alerts SET record=jsonb_set(record,'{state}','"acknowledged"'),updated_at=now()
      WHERE id=$1 AND tenant_id=$2 AND record->>'state'<>'resolved' RETURNING id`,
            [id, tenant],
        );
        if (!result.rowCount) throw new ServiceError("NOT_FOUND", "告警不存在或已恢复。", 404);
    }

    /** 解析Absent。 */
    async resolveAbsent(tenant: string, active: Set<string>): Promise<void> {
        if (!this.pool) {
            for (const a of this.alerts.values())
                if (a.tenantId === tenant && !active.has(a.id)) a.state = "resolved";
            return;
        }
        await this.pool.query(
            `UPDATE assistant.trace_alerts SET record=jsonb_set(record,'{state}','"resolved"'),updated_at=now()
      WHERE tenant_id=$1 AND record->>'state'<>'resolved' AND NOT(id=ANY($2::text[]))`,
            [tenant, [...active]],
        );
    }

    /** 保存Rotation。 */
    async saveRotation(job: RotationJob): Promise<void> {
        if (!this.pool) {
            this.rotations.set(job.plan.id, structuredClone(job));
            return;
        }
        await this.pool.query(
            `INSERT INTO assistant.trace_rotation_jobs(id,tenant_id,actor_id,record) VALUES($1,$2,$3,$4)
      ON CONFLICT(id) DO UPDATE SET record=EXCLUDED.record`,
            [job.plan.id, job.tenantId, job.actorId, JSON.stringify(job)],
        );
    }

    /** 读取密钥轮换任务（租户与操作者隔离）。 */
    async rotation(id: string, tenant: string, actor: string): Promise<RotationJob | undefined> {
        if (!this.pool) {
            const job = this.rotations.get(id);
            return job?.tenantId === tenant && job.actorId === actor
                ? structuredClone(job)
                : undefined;
        }
        const result = await this.pool.query<{ record: RotationJob }>(
            "SELECT record FROM assistant.trace_rotation_jobs WHERE id=$1 AND tenant_id=$2 AND actor_id=$3",
            [id, tenant, actor],
        );
        return result.rows[0]?.record;
    }
}
