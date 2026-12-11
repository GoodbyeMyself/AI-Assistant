/** Run Trace 根与 span 持久化、导出、保留期清理与密钥轮换候选。 */

import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { RunTraceSpan, TraceCleanupPlan, TraceCleanupResult } from "@assistant/contracts";
import { ServiceError, notFound } from "../../../shared/errors.js";
import {
    expiredSpan,
    hasCapturedPayload,
    payloadExpired,
    spanFingerprint,
    TRACE_CLEANUP_BATCH,
    TRACE_EXPORT_MAX_SPANS,
    TRACE_EXPORT_MAX_BYTES,
} from "../governance/retention.js";
import type { RunRecord } from "../../session/persistence/store.js";
import type { StoredTracePayload } from "../security/payload.js";
import type { MetricSample } from "../analytics/metrics.js";

export interface StoredSpan extends Omit<RunTraceSpan, "input" | "output"> {
    input: StoredTracePayload;
    output?: StoredTracePayload;
}
export interface TraceRoot {
    run: Pick<
        RunRecord,
        "id" | "sessionId" | "ownerId" | "tenantId" | "createdAt" | "modelConfigVersion"
    >;
    traceId: string;
}

interface CleanupJob {
    plan: TraceCleanupPlan;
    tenantId: string;
    actorId: string;
    candidates: { id: string; runId: string; fingerprint: string }[];
    result?: TraceCleanupResult;
}
type ReadRunStatus = (root: TraceRoot) => Promise<string | undefined>;

export class TraceRepository {
    failureObserver: ((tenantId: string) => Promise<void>) | undefined;
    private readonly roots = new Map<string, TraceRoot>();
    private readonly spans = new Map<string, StoredSpan>();
    private readonly cleanupJobs = new Map<string, CleanupJob>();
    private cleanupQueue: Promise<unknown> = Promise.resolve();
    readonly accesses: {
        tenantId: string;
        actorId: string;
        action: string;
        resource: string;
        outcome: string;
    }[] = [];

    /** 初始化实例依赖与状态。 */
    constructor(private readonly pool?: Pool) {}

    /** 初始化依赖与当前状态。 */
    async initialize(): Promise<void> {
        if (!this.pool) return;
        await this.pool.query(`
      CREATE TABLE IF NOT EXISTS assistant.trace_runs (
        run_id uuid PRIMARY KEY REFERENCES assistant.runs(id), tenant_id text NOT NULL,
        created_at text NOT NULL, record jsonb NOT NULL);
      CREATE INDEX IF NOT EXISTS trace_runs_tenant_idx ON assistant.trace_runs(tenant_id,created_at DESC,run_id DESC);
      CREATE TABLE IF NOT EXISTS assistant.trace_spans (
        id uuid PRIMARY KEY, run_id uuid NOT NULL REFERENCES assistant.trace_runs(run_id),
        started_at text NOT NULL, record jsonb NOT NULL);
      CREATE INDEX IF NOT EXISTS trace_spans_run_idx ON assistant.trace_spans(run_id,started_at,id);
      CREATE INDEX IF NOT EXISTS trace_payload_retention_idx ON assistant.trace_spans ((record->>'finishedAt'),run_id,id)
        WHERE record->>'status'<>'running' AND (record->'input'->>'state'='captured' OR record->'output'->>'state'='captured');
      INSERT INTO assistant.schema_migrations(version) VALUES (3) ON CONFLICT DO NOTHING;
      CREATE TABLE IF NOT EXISTS assistant.trace_cleanup_jobs (
        id uuid PRIMARY KEY, tenant_id text NOT NULL, actor_id text NOT NULL,
        record jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
      CREATE INDEX IF NOT EXISTS trace_cleanup_tenant_idx ON assistant.trace_cleanup_jobs(tenant_id,created_at);
      INSERT INTO assistant.schema_migrations(version) VALUES (4) ON CONFLICT DO NOTHING;
    `);
        // An abandoned call is unknown, never inferred successful and never replayed.
        await this.pool.query(
            `UPDATE assistant.trace_spans
      SET record=jsonb_set(jsonb_set(record,'{status}','"unknown"'),'{finishedAt}',to_jsonb($1::text))
      WHERE record->>'status'='running'`,
            [new Date().toISOString()],
        );
    }

    /** 启动运行。 */
    async startRun(run: RunRecord): Promise<void> {
        // Never persist Run.message, credentials or attachments a second time.
        const root: TraceRoot = {
            run: {
                id: run.id,
                sessionId: run.sessionId,
                ownerId: run.ownerId,
                tenantId: run.tenantId,
                createdAt: run.createdAt,
                modelConfigVersion: run.modelConfigVersion,
            },
            traceId: run.id,
        };
        if (!this.pool) {
            this.roots.set(run.id, root);
            return;
        }
        await this.pool.query(
            "INSERT INTO assistant.trace_runs(run_id,tenant_id,created_at,record) VALUES($1,$2,$3,$4)",
            [run.id, run.tenantId, run.createdAt, JSON.stringify(root)],
        );
    }

    /** 按 run_id 读取 trace 根元数据（不含用户消息正文）。 */
    async root(id: string): Promise<TraceRoot | undefined> {
        if (!this.pool) return structuredClone(this.roots.get(id));
        const result = await this.pool.query<{ record: TraceRoot }>(
            "SELECT record FROM assistant.trace_runs WHERE run_id=$1",
            [id],
        );
        return result.rows[0]?.record;
    }

    /** 列出当前状态。 */
    async list(
        tenant: string,
        cursor: [string, string] | undefined,
        sessionId?: string,
        ownerId?: string,
        groupBySession = false,
        canIncludeInTotal?: (runId: string) => Promise<boolean>,
        sessionName?: { keyword: string; matches: (runId: string) => Promise<boolean> },
    ): Promise<{ rows: TraceRoot[]; total?: number }> {
        if (!this.pool) {
            const ordered = [...this.roots.values()]
                .filter(
                    ({ run }) =>
                        run.tenantId === tenant &&
                        (ownerId === undefined || run.ownerId === ownerId) &&
                        (!sessionId || run.sessionId === sessionId),
                )
                .sort(
                    (a, b) =>
                        b.run.createdAt.localeCompare(a.run.createdAt) ||
                        b.run.id.localeCompare(a.run.id),
                );
            // 内存仓缺少 SQL 的会话关联，计数时复用服务的可见性检查。
            const checkVisibility = sessionName?.matches ?? canIncludeInTotal;
            const allowed = checkVisibility
                ? await Promise.all(ordered.map(({ run }) => checkVisibility(run.id)))
                : undefined;
            const seen = new Set<string>();
            // 先取每个会话最新的运行，再应用分页游标。
            const visible = ordered.filter(({ run }, index) => {
                if (allowed?.[index] === false) return false;
                if (!groupBySession) return true;
                if (seen.has(run.sessionId)) return false;
                seen.add(run.sessionId);
                return true;
            });
            const rows = visible
                .filter(
                    ({ run }) =>
                        !cursor ||
                        run.createdAt < cursor[0] ||
                        (run.createdAt === cursor[0] && run.id < cursor[1]),
                )
                .slice(0, 11);
            return { rows, ...(canIncludeInTotal ? { total: visible.length } : {}) };
        }

        const visible = `FROM assistant.trace_runs t JOIN assistant.runs r ON r.id=t.run_id AND r.tenant_id=t.tenant_id
       JOIN assistant.sessions s ON s.id=r.session_id AND s.tenant_id=r.tenant_id AND s.owner_id=r.owner_id
       WHERE t.tenant_id=$1 AND ($2::uuid IS NULL OR r.session_id=$2)
       AND ($3::text IS NULL OR (r.owner_id=$3 AND s.record->>'status'<>'deleted'))
       AND ($4::text IS NULL OR strpos(lower(s.record->>'title'), lower($4)) > 0)`;
        const scope = [tenant, sessionId ?? null, ownerId ?? null, sessionName?.keyword ?? null];
        const page = this.pool.query<{ record: TraceRoot }>(
            groupBySession
                ? `SELECT record FROM (
         SELECT t.record,t.created_at,t.run_id,
                row_number() OVER (PARTITION BY r.session_id ORDER BY t.created_at DESC,t.run_id DESC) AS position
         ${visible}
       ) visible
       WHERE position=1
       AND ($5::text IS NULL OR (created_at,run_id)<($5,$6::uuid))
       ORDER BY created_at DESC,run_id DESC LIMIT 11`
                : `SELECT t.record ${visible}
       AND ($5::text IS NULL OR (t.created_at,t.run_id)<($5,$6::uuid))
       ORDER BY t.created_at DESC,t.run_id DESC LIMIT 11`,
            [...scope, cursor?.[0] ?? null, cursor?.[1] ?? null],
        );
        // 仅管理分页请求计数，轨迹连续加载沿用原查询成本。
        const [result, count] = await Promise.all([
            page,
            canIncludeInTotal
                ? this.pool.query<{ count: string }>(
                      `SELECT count(${groupBySession ? "DISTINCT r.session_id" : "*"}) ${visible}`,
                      scope,
                  )
                : undefined,
        ]);
        return {
            rows: result.rows.map((row) => row.record),
            ...(count ? { total: Number(count.rows[0]?.count ?? 0) } : {}),
        };
    }

    /** upsert span record（含加密 payload 元数据）。 */
    async put(span: StoredSpan): Promise<void> {
        if (!this.pool) {
            this.spans.set(span.id, structuredClone(span));
            return;
        }
        await this.pool.query(
            `INSERT INTO assistant.trace_spans(id,run_id,started_at,record) VALUES($1,$2,$3,$4)
      ON CONFLICT(id) DO UPDATE SET record=EXCLUDED.record`,
            [span.id, span.runId, span.startedAt, JSON.stringify(span)],
        );
    }

    /** 按 span id 与 runId 读取单条 span。 */
    async span(id: string, runId: string): Promise<StoredSpan | undefined> {
        if (!this.pool) {
            const span = this.spans.get(id);
            return span?.runId === runId ? structuredClone(span) : undefined;
        }
        const result = await this.pool.query<{ record: StoredSpan }>(
            "SELECT record FROM assistant.trace_spans WHERE id=$1 AND run_id=$2",
            [id, runId],
        );
        return result.rows[0]?.record;
    }

    /** 列出Spans。 */
    async listSpans(runId: string, offset: number): Promise<StoredSpan[]> {
        if (!this.pool)
            return [...this.spans.values()]
                .filter((s) => s.runId === runId)
                .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id))
                .slice(offset, offset + 101);
        const result = await this.pool.query<{ record: StoredSpan }>(
            "SELECT record FROM assistant.trace_spans WHERE run_id=$1 ORDER BY started_at,id LIMIT 101 OFFSET $2",
            [runId, offset],
        );
        return result.rows.map((row) => row.record);
    }

    /** 记录 trace 读/写/清理等审计事件；失败时通知 failureObserver。 */
    async access(
        tenantId: string,
        actorId: string,
        action: string,
        resource: string,
        outcome = "attempt",
    ): Promise<void> {
        if (!this.pool) {
            this.accesses.push({ tenantId, actorId, action, resource, outcome });
            return;
        }
        try {
            await this.pool.query(
                "INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome) VALUES($1,$2,$3,$4,$5,$6)",
                [randomUUID(), actorId, tenantId, action, resource, outcome],
            );
        } catch (error) {
            await this.failureObserver?.(tenantId).catch(() => undefined);
            throw error;
        }
    }

    /** 导出 Run 的 span 列表，可选含加密正文并受字节预算限制。 */
    async exportSpans(runId: string, includeContent: boolean): Promise<StoredSpan[]> {
        if (!this.pool) {
            const rows = [...this.spans.values()]
                .filter((s) => s.runId === runId)
                .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id))
                .slice(0, TRACE_EXPORT_MAX_SPANS + 1);
            if (
                includeContent &&
                rows.reduce((size, row) => size + Buffer.byteLength(JSON.stringify(row)), 0) >
                    TRACE_EXPORT_MAX_BYTES * 2
            )
                throw new ServiceError(
                    "TRACE_EXPORT_TOO_LARGE",
                    "正文超过导出预算，本次未导出。",
                    413,
                );
            return rows.map((row) => {
                const result = structuredClone(row);
                if (!includeContent) {
                    delete result.input.encrypted;
                    if (result.output) delete result.output.encrypted;
                }
                return result;
            });
        }
        if (includeContent) {
            const budget = await this.pool.query<{ bytes: string }>(
                "SELECT COALESCE(SUM(octet_length(record::text)),0) AS bytes FROM (SELECT record FROM assistant.trace_spans WHERE run_id=$1 LIMIT $2) t",
                [runId, TRACE_EXPORT_MAX_SPANS + 1],
            );
            if (Number(budget.rows[0]?.bytes) > TRACE_EXPORT_MAX_BYTES * 2)
                throw new ServiceError(
                    "TRACE_EXPORT_TOO_LARGE",
                    "正文超过导出预算，本次未导出。",
                    413,
                );
        }
        const result = await this.pool.query<{ record: StoredSpan }>(
            includeContent
                ? "SELECT record FROM assistant.trace_spans WHERE run_id=$1 ORDER BY started_at,id LIMIT $2"
                : "SELECT record #- '{input,encrypted}' #- '{output,encrypted}' AS record FROM assistant.trace_spans WHERE run_id=$1 ORDER BY started_at,id LIMIT $2",
            [runId, TRACE_EXPORT_MAX_SPANS + 1],
        );
        return result.rows.map((row) => row.record);
    }

    /** 预览保留期外可清理的 captured payload，生成带 confirmationDigest 的计划。 */
    async prepareCleanup(
        tenantId: string,
        actorId: string,
        retentionDays: number,
        cutoff: string,
        now: number,
        readStatus: ReadRunStatus,
    ): Promise<TraceCleanupPlan> {
        let eligible: StoredSpan[];
        if (this.pool) {
            const result = await this.pool.query<{ record: StoredSpan }>(
                `SELECT s.record FROM assistant.trace_spans s JOIN assistant.trace_runs t ON t.run_id=s.run_id
         JOIN assistant.runs r ON r.id=s.run_id WHERE t.tenant_id=$1
         AND r.status IN ('completed','failed','cancelled') AND s.record->>'status'<>'running'
         AND s.record->>'finishedAt'<$2
         AND (s.record->'input'->>'state'='captured' OR s.record->'output'->>'state'='captured')
         ORDER BY s.started_at,s.id LIMIT $3`,
                [tenantId, cutoff, TRACE_CLEANUP_BATCH + 1],
            );
            eligible = result.rows.map((row) => row.record);
        } else {
            eligible = [];
            for (const span of this.spans.values()) {
                const root = this.roots.get(span.runId);
                if (!root || root.run.tenantId !== tenantId || !hasCapturedPayload(span)) continue;
                const status = await readStatus(root);
                if (status && payloadExpired(span, status, cutoff))
                    eligible.push(structuredClone(span));
            }
            eligible.sort(
                (a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id),
            );
        }
        const selected = eligible.slice(0, TRACE_CLEANUP_BATCH);
        const payloads = selected.flatMap((span) =>
            [span.input, span.output].filter((p) => p?.state === "captured"),
        );
        const candidates = selected.map((span) => ({
            id: span.id,
            runId: span.runId,
            fingerprint: spanFingerprint(span),
        }));
        const id = randomUUID();
        const plan: TraceCleanupPlan = {
            id,
            cutoff,
            retentionDays,
            expiresAt: new Date(now + 10 * 60000).toISOString(),
            spanCount: selected.length,
            payloadCount: payloads.length,
            bytes: payloads.reduce((sum, p) => sum + (p?.bytes ?? 0), 0),
            hasMore: eligible.length > TRACE_CLEANUP_BATCH,
            confirmationDigest: createHash("sha256")
                .update(
                    JSON.stringify({ id, tenantId, actorId, cutoff, retentionDays, candidates }),
                )
                .digest("hex"),
        };
        const job: CleanupJob = { plan, tenantId, actorId, candidates };
        if (this.pool)
            await this.pool.query(
                "INSERT INTO assistant.trace_cleanup_jobs(id,tenant_id,actor_id,record) VALUES($1,$2,$3,$4)",
                [id, tenantId, actorId, JSON.stringify(job)],
            );
        else this.cleanupJobs.set(id, structuredClone(job));
        return plan;
    }

    /** 执行Cleanup。 */
    async executeCleanup(
        id: string,
        digest: string,
        tenantId: string,
        actorId: string,
        retentionDays: number,
        now: () => number,
        readStatus: ReadRunStatus,
    ): Promise<TraceCleanupResult> {
        /** 校验 cleanup job 存在、digest 匹配且预览未过期。 */
        const validate = (job: CleanupJob | undefined): CleanupJob => {
            if (!job || job.tenantId !== tenantId || job.actorId !== actorId) throw notFound();
            if (job.plan.confirmationDigest !== digest)
                throw new ServiceError(
                    "CLEANUP_CONFIRMATION_INVALID",
                    "清理确认与预览不一致。",
                    409,
                );
            if (job.result) return job;
            if (Date.parse(job.plan.expiresAt) <= now())
                throw new ServiceError("CLEANUP_PLAN_EXPIRED", "清理预览已过期，请重新预览。", 409);
            if (job.plan.retentionDays !== retentionDays)
                throw new ServiceError("CLEANUP_PLAN_CHANGED", "保留策略已变化，请重新预览。", 409);
            return job;
        };

        /** 确认候选 span 指纹与 Run 终态仍满足过期清理条件。 */
        const verify = (job: CleanupJob, spans: StoredSpan[], statuses: Map<string, string>) => {
            const actual = new Map(spans.map((span) => [span.id, span]));
            for (const candidate of job.candidates) {
                const span = actual.get(candidate.id),
                    status = statuses.get(candidate.runId);
                if (
                    !span ||
                    !status ||
                    span.runId !== candidate.runId ||
                    spanFingerprint(span) !== candidate.fingerprint ||
                    !payloadExpired(span, status, job.plan.cutoff) ||
                    !hasCapturedPayload(span)
                )
                    throw new ServiceError(
                        "CLEANUP_PLAN_CHANGED",
                        "记录已变化，请重新预览；本次未清理。",
                        409,
                    );
            }
        };

        /** 从 CleanupJob 构造对外 TraceCleanupResult。 */
        const resultFor = (job: CleanupJob): TraceCleanupResult => ({
            id,
            completedAt: new Date(now()).toISOString(),
            spanCount: job.plan.spanCount,
            payloadCount: job.plan.payloadCount,
            bytes: job.plan.bytes,
        });
        if (!this.pool) {
            const operation = this.cleanupQueue.then(async () => {
                const job = validate(this.cleanupJobs.get(id));
                if (job.result) return structuredClone(job.result);
                const statuses = new Map<string, string>();
                for (const c of job.candidates) {
                    const root = this.roots.get(c.runId);
                    if (!root || root.run.tenantId !== tenantId) throw notFound();
                    const status = await readStatus(root);
                    if (status) statuses.set(c.runId, status);
                }

                /** 内存模式下按 job 候选 id 收集当前 span 快照。 */
                const current = () =>
                    job.candidates.flatMap((c) => {
                        const span = this.spans.get(c.id);
                        return span ? [span] : [];
                    });
                verify(job, current(), statuses);
                const result = resultFor(job);
                await this.access(tenantId, actorId, "trace.cleanup.commit", id);
                validate(job);
                verify(job, current(), statuses);
                for (const span of current())
                    this.spans.set(span.id, expiredSpan(span, result.completedAt));
                job.result = result;
                this.accesses.push({
                    tenantId,
                    actorId,
                    action: "trace.cleanup.completed",
                    resource: `${id}:${result.payloadCount}`,
                    outcome: "success",
                });
                return structuredClone(result);
            });
            this.cleanupQueue = operation.catch(() => undefined);
            return operation;
        }
        const db = await this.pool.connect();
        try {
            await db.query("BEGIN");
            const selected = await db.query<{ record: CleanupJob }>(
                "SELECT record FROM assistant.trace_cleanup_jobs WHERE id=$1 AND tenant_id=$2 AND actor_id=$3 FOR UPDATE",
                [id, tenantId, actorId],
            );
            const job = validate(selected.rows[0]?.record);
            if (job.result) {
                await db.query("COMMIT");
                return job.result;
            }
            const rows = await db.query<{ record: StoredSpan; status: string }>(
                `SELECT s.record,r.status FROM assistant.trace_spans s JOIN assistant.runs r ON r.id=s.run_id
         JOIN assistant.trace_runs t ON t.run_id=s.run_id WHERE s.id=ANY($1::uuid[]) AND t.tenant_id=$2
         ORDER BY s.run_id,s.id FOR UPDATE OF s,r`,
                [job.candidates.map((c) => c.id), tenantId],
            );
            verify(
                job,
                rows.rows.map((row) => row.record),
                new Map(rows.rows.map((row) => [row.record.runId, row.status])),
            );
            const result = resultFor(job);
            for (const row of rows.rows)
                await db.query("UPDATE assistant.trace_spans SET record=$2 WHERE id=$1", [
                    row.record.id,
                    JSON.stringify(expiredSpan(row.record, result.completedAt)),
                ]);
            job.result = result;
            await db.query("UPDATE assistant.trace_cleanup_jobs SET record=$2 WHERE id=$1", [
                id,
                JSON.stringify(job),
            ]);
            await db.query(
                "INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome) VALUES($1,$2,$3,'trace.cleanup.completed',$4,'success')",
                [randomUUID(), actorId, tenantId, `${id}:${result.payloadCount}`],
            );
            await db.query("COMMIT");
            return result;
        } catch (error) {
            await db.query("ROLLBACK");
            throw error;
        } finally {
            db.release();
        }
    }

    /** span 写入失败时尽力通知租户 persistence 告警（不掩盖原错误）。 */
    async reportFailure(runId: string, knownTenant?: string): Promise<void> {
        try {
            const tenant = knownTenant ?? (await this.root(runId))?.run.tenantId;
            if (tenant) await this.failureObserver?.(tenant);
        } catch {
            /* Original persistence failure remains authoritative. */
        }
    }

    /** 内存 store 上按时间窗抽取 metrics 样本（无 PG 时运维指标用）。 */
    metricSamples(tenantId: string, from: string, to: string): MetricSample[] {
        return [...this.spans.values()].flatMap((span) => {
            const root = this.roots.get(span.runId);
            if (
                !root ||
                root.run.tenantId !== tenantId ||
                span.startedAt < from ||
                span.startedAt >= to ||
                (span.kind !== "model" && span.kind !== "tool")
            )
                return [];
            return [
                {
                    kind: span.kind,
                    name:
                        span.kind === "model"
                            ? root.run.modelConfigVersion
                            : span.serverId
                              ? `${span.serverId}/${span.toolName ?? span.name}`
                              : span.name,
                    status: span.status,
                    startedAt: span.startedAt,
                    ...(span.finishedAt ? { finishedAt: span.finishedAt } : {}),
                    ...(span.usage ? { usage: span.usage } : {}),
                },
            ];
        });
    }

    /** 无 PG 时返回内存 roots 中的 tenantId 列表。 */
    memoryTenantIds(): string[] {
        return [...new Set([...this.roots.values()].map((root) => root.run.tenantId))];
    }

    /** 统计各 keyId 在 captured payload 中的引用次数（轮换/退役用）。 */
    async liveKeyReferences(tenantId?: string): Promise<Map<string, number>> {
        if (this.pool) {
            const result = await this.pool.query<{ id: string | null; count: string }>(
                `SELECT p.value->>'keyId' AS id,count(*) AS count
        FROM assistant.trace_spans s JOIN assistant.trace_runs t ON t.run_id=s.run_id
        CROSS JOIN LATERAL (VALUES(s.record->'input'),(s.record->'output')) p(value)
        WHERE ($1::text IS NULL OR t.tenant_id=$1) AND p.value->>'state'='captured' GROUP BY 1`,
                [tenantId ?? null],
            );
            return new Map(result.rows.map((r) => [r.id ?? "", Number(r.count)]));
        }
        const counts = new Map<string, number>();
        for (const span of this.spans.values())
            if (tenantId === undefined || this.roots.get(span.runId)?.run.tenantId === tenantId)
                for (const payload of [span.input, span.output])
                    if (payload?.state === "captured")
                        counts.set(payload.keyId ?? "", (counts.get(payload.keyId ?? "") ?? 0) + 1);
        return counts;
    }

    /** 列出已结束 Run 中 keyId 非 active 的 span（批量 reencrypt 候选）。 */
    async rotationCandidates(tenantId: string, active: string): Promise<StoredSpan[]> {
        if (this.pool) {
            const result = await this.pool.query<{ record: StoredSpan }>(
                `SELECT s.record FROM assistant.trace_spans s JOIN assistant.trace_runs t ON t.run_id=s.run_id
        JOIN assistant.runs r ON r.id=s.run_id WHERE t.tenant_id=$1 AND r.status IN ('completed','failed','cancelled','interrupted')
        AND s.record->>'status'<>'running' AND ((s.record->'input'->>'state'='captured' AND s.record->'input'->>'keyId' IS DISTINCT FROM $2)
          OR (s.record->'output'->>'state'='captured' AND s.record->'output'->>'keyId' IS DISTINCT FROM $2))
        ORDER BY s.started_at,s.id LIMIT 100`,
                [tenantId, active],
            );
            return result.rows.map((row) => row.record);
        }
        return [...this.spans.values()]
            .filter(
                (s) =>
                    this.roots.get(s.runId)?.run.tenantId === tenantId &&
                    s.status !== "running" &&
                    [s.input, s.output].some((p) => p?.state === "captured" && p.keyId !== active),
            )
            .slice(0, 100)
            .map((s) => structuredClone(s));
    }

    /** 替换Rotated。 */
    async replaceRotated(
        tenantId: string,
        actorId: string,
        changes: { before: StoredSpan; after: StoredSpan }[],
    ): Promise<number> {
        if (!this.pool) {
            for (const c of changes)
                if (
                    this.roots.get(c.before.runId)?.run.tenantId !== tenantId ||
                    !this.spans.has(c.before.id) ||
                    spanFingerprint(this.spans.get(c.before.id)!) !== spanFingerprint(c.before)
                )
                    throw new ServiceError("TRACE_CHANGED", "记录已变化，请重试轮换。", 409);
            await this.access(
                tenantId,
                actorId,
                "trace.keys.rotate.prepared",
                String(changes.length),
            );
            for (const c of changes)
                if (
                    !this.spans.has(c.before.id) ||
                    spanFingerprint(this.spans.get(c.before.id)!) !== spanFingerprint(c.before)
                )
                    throw new ServiceError("TRACE_CHANGED", "记录已变化。", 409);
            for (const c of changes) this.spans.set(c.after.id, structuredClone(c.after));
            return changes.length;
        }
        const db = await this.pool.connect();
        try {
            await db.query("BEGIN");
            const rows = await db.query<{ record: StoredSpan }>(
                `SELECT s.record FROM assistant.trace_spans s JOIN assistant.trace_runs t ON t.run_id=s.run_id
        WHERE s.id=ANY($1::uuid[]) AND t.tenant_id=$2 ORDER BY s.id FOR UPDATE OF s`,
                [changes.map((c) => c.before.id), tenantId],
            );
            const current = new Map(rows.rows.map((r) => [r.record.id, r.record]));
            for (const c of changes)
                if (
                    !current.has(c.before.id) ||
                    spanFingerprint(current.get(c.before.id)!) !== spanFingerprint(c.before)
                )
                    throw new ServiceError("TRACE_CHANGED", "记录已变化，请重试轮换。", 409);
            for (const c of changes)
                await db.query("UPDATE assistant.trace_spans SET record=$2 WHERE id=$1", [
                    c.after.id,
                    JSON.stringify(c.after),
                ]);
            await db.query(
                "INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome) VALUES($1,$2,$3,'trace.keys.rotated',$4,'success')",
                [randomUUID(), actorId, tenantId, String(changes.length)],
            );
            await db.query("COMMIT");
            return changes.length;
        } catch (error) {
            await db.query("ROLLBACK");
            throw error;
        } finally {
            db.release();
        }
    }
}
