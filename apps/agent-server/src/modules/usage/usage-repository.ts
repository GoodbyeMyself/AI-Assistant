/** 按租户/用户/模型等维度聚合 Token 调用记录并分页查询。 */

import type { Pool } from "pg";
import type {
    TokenUsageCall,
    TokenUsageTotals,
    TokenUsageGroup,
    TokenUsageReport,
} from "@assistant/contracts";
import { ServiceError } from "../../shared/errors.js";

export interface UsageFilter {
    tenantId: string;
    platform?: boolean;
    ownerId?: string;
    userId?: string | undefined;
    modelId?: string | undefined;
    source?: TokenUsageCall["source"] | undefined;
    start: string;
    end: string;
    from: string;
    to: string;
    interval: "day" | "week" | "month";
    page: number;
    pageSize: number;
}
export interface UsageRepository {
    initialize(): Promise<void>;
    start(record: TokenUsageCall): Promise<void>;
    finish(record: TokenUsageCall): Promise<void>;
    query(filter: UsageFilter): Promise<TokenUsageReport>;
}

const userKey = (r: TokenUsageCall) =>
    `[${JSON.stringify(r.tenantId)}, ${JSON.stringify(r.userId)}]`;

const zero = (): TokenUsageTotals => ({
    calls: 0,
    knownCalls: 0,
    unknownCalls: 0,
    failedCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cachedInputTokens: 0,
    cacheReportedCalls: 0,
    reasoningTokens: 0,
});

/** 将多条 TokenUsageCall 累加为 TokenUsageTotals。 */
function sum(rows: TokenUsageCall[]): TokenUsageTotals {
    const result = zero();
    for (const row of rows) {
        result.calls++;
        if (row.totalTokens === undefined) result.unknownCalls++;
        else result.knownCalls++;
        if (row.outcome === "failed" || row.outcome === "cancelled") result.failedCalls++;
        result.inputTokens += row.inputTokens ?? 0;
        result.outputTokens += row.outputTokens ?? 0;
        result.totalTokens += row.totalTokens ?? 0;
        result.cachedInputTokens += row.cachedInputTokens ?? 0;
        result.reasoningTokens += row.reasoningTokens ?? 0;
        if (row.cachedInputTokens !== undefined) result.cacheReportedCalls++;
    }
    return result;
}

/** 按 interval 将 UTC+8 日历对齐到 day/week/month 桶键。 */
function bucket(iso: string, interval: UsageFilter["interval"]): string {
    const d = new Date(Date.parse(iso) + 8 * 3600000);
    if (interval === "week") d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    if (interval === "month") d.setUTCDate(1);
    return d.toISOString().slice(0, 10);
}

/** 内存中过滤、分组并分页，生成 TokenUsageReport（Postgres 与 Memory 共用）。 */
export function aggregateUsage(all: TokenUsageCall[], f: UsageFilter): TokenUsageReport {
    const base = all.filter(
        (r) =>
            (f.platform === true || r.tenantId === f.tenantId) &&
            (!f.ownerId || r.userId === f.ownerId) &&
            r.startedAt >= f.start &&
            r.startedAt < f.end &&
            (!f.source || r.source === f.source),
    );
    const rows = base.filter(
        (r) => (!f.userId || r.userId === f.userId) && (!f.modelId || r.modelId === f.modelId),
    );

    /** 按 key 函数分组 rows 并计算每组 sum。 */
    const group = (
        key: (r: TokenUsageCall) => string,
        label: (r: TokenUsageCall) => string,
    ): TokenUsageGroup[] => {
        const groups = new Map<string, TokenUsageCall[]>();
        for (const r of rows) {
            const k = key(r);
            groups.set(k, [...(groups.get(k) ?? []), r]);
        }
        return [...groups].map(([key, items]) => ({ key, label: label(items[0]!), ...sum(items) }));
    };
    return {
        timezone: "Asia/Shanghai",
        scope: f.platform ? "platform" : f.ownerId ? "self" : "tenant",
        from: f.from,
        to: f.to,
        interval: f.interval,
        totals: sum(rows),
        trend: group(
            (r) => bucket(r.startedAt, f.interval),
            (r) => bucket(r.startedAt, f.interval),
        ).sort((a, b) => a.key.localeCompare(b.key)),
        models: group(
            (r) => `${r.modelId}:${r.model}`,
            (r) => `${r.modelName} · ${r.model}`,
        ).sort((a, b) => b.totalTokens - a.totalTokens),
        users: group(
            (r) => (f.platform ? userKey(r) : r.userId),
            (r) => (f.platform ? `${r.userName} · ${r.tenantId} / ${r.userId}` : r.userName),
        ).sort((a, b) => b.totalTokens - a.totalTokens),
        modelOptions: [
            ...new Map(base.map((r) => [r.modelId, { id: r.modelId, name: r.modelName }])).values(),
        ],
        userOptions: [
            ...new Map(
                base.map((r) => [
                    f.platform ? userKey(r) : r.userId,
                    {
                        id: f.platform ? userKey(r) : r.userId,
                        name: f.platform
                            ? `${r.userName} · ${r.tenantId} / ${r.userId}`
                            : r.userName,
                    },
                ]),
            ).values(),
        ],
        details: rows
            .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id))
            .slice((f.page - 1) * f.pageSize, f.page * f.pageSize),
        page: f.page,
        pageSize: f.pageSize,
        detailCount: rows.length,
    };
}
export class MemoryUsageRepository implements UsageRepository {
    private readonly records = new Map<string, TokenUsageCall>();

    /** 初始化依赖与当前状态。 */
    initialize(): Promise<void> {
        return Promise.resolve();
    }

    /** 启动当前状态。 */
    start(record: TokenUsageCall): Promise<void> {
        if (!this.records.has(record.id)) this.records.set(record.id, structuredClone(record));
        return Promise.resolve();
    }

    /** 结束当前状态。 */
    finish(record: TokenUsageCall): Promise<void> {
        const old = this.records.get(record.id);
        if (
            old?.outcome === "running" &&
            old.tenantId === record.tenantId &&
            old.userId === record.userId
        )
            this.records.set(record.id, structuredClone(record));
        return Promise.resolve();
    }

    /** 在内存 records 上执行 aggregateUsage。 */
    query(filter: UsageFilter): Promise<TokenUsageReport> {
        return Promise.resolve(
            aggregateUsage(
                [...this.records.values()].map((r) => structuredClone(r)),
                filter,
            ),
        );
    }
}

const metrics = `count(*) AS calls,
 count(*) FILTER(WHERE record ? 'totalTokens') AS "knownCalls",
 count(*) FILTER(WHERE NOT record ? 'totalTokens') AS "unknownCalls",
 count(*) FILTER(WHERE outcome IN ('failed','cancelled')) AS "failedCalls",
 coalesce(sum((record->>'inputTokens')::bigint),0) AS "inputTokens",
 coalesce(sum((record->>'outputTokens')::bigint),0) AS "outputTokens",
 coalesce(sum((record->>'totalTokens')::bigint),0) AS "totalTokens",
 coalesce(sum((record->>'cachedInputTokens')::bigint),0) AS "cachedInputTokens",
 count(*) FILTER(WHERE record ? 'cachedInputTokens') AS "cacheReportedCalls",
 coalesce(sum((record->>'reasoningTokens')::bigint),0) AS "reasoningTokens"`;

/** SQL aggregates and paging keep a year of usage out of Node process memory. */
export class PostgresUsageRepository implements UsageRepository {
    /** 初始化实例依赖与状态。 */
    constructor(private readonly pool: Pool) {}

    /** 初始化依赖与当前状态。 */
    async initialize(): Promise<void> {
        await this.pool.query(`CREATE TABLE IF NOT EXISTS assistant.token_usage (
      id uuid PRIMARY KEY, tenant_id text NOT NULL,owner_id text NOT NULL,model_id text NOT NULL,
      source text NOT NULL,
      started_at timestamptz NOT NULL,outcome text NOT NULL CHECK(outcome IN ('running','succeeded','failed','cancelled','unknown')),
      record jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='assistant.token_usage'::regclass
            AND conname='token_usage_source_v2_check') THEN
          ALTER TABLE assistant.token_usage DROP CONSTRAINT IF EXISTS token_usage_source_check;
          ALTER TABLE assistant.token_usage ADD CONSTRAINT token_usage_source_v2_check
              CHECK(source IN ('conversation','connection-test','memory'));
        END IF;
      END $$;
      CREATE INDEX IF NOT EXISTS token_usage_tenant_time_idx ON assistant.token_usage(tenant_id,started_at);
      CREATE INDEX IF NOT EXISTS token_usage_owner_time_idx ON assistant.token_usage(tenant_id,owner_id,started_at);
      CREATE INDEX IF NOT EXISTS token_usage_model_time_idx ON assistant.token_usage(tenant_id,model_id,started_at);
      UPDATE assistant.token_usage SET outcome='unknown',record=record || jsonb_build_object('outcome','unknown','finishedAt',to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),updated_at=now() WHERE outcome='running';`);
    }

    /** 启动当前状态。 */
    async start(r: TokenUsageCall): Promise<void> {
        try {
            await this.pool.query(
                "INSERT INTO assistant.token_usage(id,tenant_id,owner_id,model_id,source,started_at,outcome,record) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING",
                [
                    r.id,
                    r.tenantId,
                    r.userId,
                    r.modelId,
                    r.source,
                    r.startedAt,
                    r.outcome,
                    JSON.stringify(r),
                ],
            );
        } catch {
            throw new ServiceError(
                "TOKEN_USAGE_STORAGE_UNAVAILABLE",
                "模型用量记录暂不可用。",
                503,
            );
        }
    }

    /** 结束当前状态。 */
    async finish(r: TokenUsageCall): Promise<void> {
        try {
            await this.pool.query(
                "UPDATE assistant.token_usage SET outcome=$2,record=$3,updated_at=now() WHERE id=$1 AND tenant_id=$4 AND owner_id=$5 AND outcome='running'",
                [r.id, r.outcome, JSON.stringify(r), r.tenantId, r.userId],
            );
        } catch {
            throw new ServiceError(
                "TOKEN_USAGE_STORAGE_UNAVAILABLE",
                "模型用量记录暂不可用。",
                503,
            );
        }
    }

    /** PostgreSQL CTE 聚合 trend/models/users 与分页明细。 */
    async query(f: UsageFilter): Promise<TokenUsageReport> {
        const sql = `WITH base AS MATERIALIZED (
      SELECT * FROM assistant.token_usage WHERE ($11::boolean OR tenant_id=$1) AND ($2::text IS NULL OR owner_id=$2)
      AND started_at >= $3::timestamptz AND started_at < $4::timestamptz AND ($5::text IS NULL OR source=$5)),
      selected AS MATERIALIZED(SELECT * FROM base WHERE ($6::text IS NULL OR owner_id=$6) AND ($7::text IS NULL OR model_id=$7)),
      totals AS(SELECT ${metrics} FROM selected),
      trend AS(SELECT to_char(date_trunc($8::text,started_at AT TIME ZONE 'Asia/Shanghai'),'YYYY-MM-DD') AS key,
        to_char(date_trunc($8::text,started_at AT TIME ZONE 'Asia/Shanghai'),'YYYY-MM-DD') AS label,${metrics} FROM selected GROUP BY 1,2),
      models AS(SELECT model_id || ':' || (record->>'model') AS key,max(record->>'modelName') || ' · ' || (record->>'model') AS label,${metrics} FROM selected GROUP BY model_id,record->>'model'),
      users AS(SELECT CASE WHEN $11::boolean THEN jsonb_build_array(tenant_id,owner_id)::text ELSE owner_id END AS key,
        max(record->>'userName') || CASE WHEN $11::boolean THEN ' · ' || tenant_id || ' / ' || owner_id ELSE '' END AS label,
        ${metrics} FROM selected GROUP BY tenant_id,owner_id),
      details AS(SELECT record FROM selected ORDER BY started_at DESC,id DESC LIMIT $9 OFFSET $10),
      model_options AS(SELECT model_id AS id,max(record->>'modelName') AS name FROM base GROUP BY model_id),
      user_options AS(SELECT CASE WHEN $11::boolean THEN jsonb_build_array(tenant_id,owner_id)::text ELSE owner_id END AS id, max(record->>'userName') || CASE WHEN $11::boolean THEN ' · ' || tenant_id || ' / ' || owner_id ELSE '' END AS name FROM base GROUP BY tenant_id,owner_id)
      SELECT jsonb_build_object('totals',(SELECT to_jsonb(t) FROM totals t),
      'trend',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY key) FROM trend t),'[]'::jsonb),
      'models',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY "totalTokens" DESC) FROM models t),'[]'::jsonb),
      'users',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY "totalTokens" DESC) FROM users t),'[]'::jsonb),
      'details',coalesce((SELECT jsonb_agg(record) FROM details),'[]'::jsonb),
      'modelOptions',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY name) FROM model_options t),'[]'::jsonb),
      'userOptions',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY name) FROM user_options t),'[]'::jsonb)) AS report`;
        const result = await this.pool.query<{
            report: Pick<
                TokenUsageReport,
                "totals" | "trend" | "models" | "users" | "details" | "modelOptions" | "userOptions"
            >;
        }>(sql, [
            f.tenantId,
            f.ownerId ?? null,
            f.start,
            f.end,
            f.source ?? null,
            f.userId ?? null,
            f.modelId ?? null,
            f.interval,
            f.pageSize,
            (f.page - 1) * f.pageSize,
            f.platform === true,
        ]);
        const report = result.rows[0]!.report;
        return {
            ...report,
            timezone: "Asia/Shanghai",
            scope: f.platform ? "platform" : f.ownerId ? "self" : "tenant",
            from: f.from,
            to: f.to,
            interval: f.interval,
            page: f.page,
            pageSize: f.pageSize,
            detailCount: report.totals.calls,
        };
    }
}
