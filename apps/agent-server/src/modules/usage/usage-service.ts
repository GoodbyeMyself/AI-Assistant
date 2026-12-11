/** Token 用量统计。 */

import { z } from "zod";
import type { VerifiedPrincipal } from "@assistant/context";
import type { TokenUsageQuery, TokenUsageReport } from "@assistant/contracts";
import { ServiceError } from "../../shared/errors.js";
import { UsageCollector, type UsageBinding, type UsageBudgetGuard } from "./usage-collector.js";
import type { UsageRepository } from "./usage-repository.js";

const date = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((v) => {
        const d = new Date(v + "T00:00:00Z");
        return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
    });
const schema = z
    .object({
        scope: z.enum(["self", "platform"]).default("self"),
        from: date.optional(),
        to: date.optional(),
        interval: z.enum(["day", "week", "month"]).default("day"),
        modelId: z.string().min(1).max(64).optional(),
        userId: z.string().min(1).max(200).optional(),
        source: z.enum(["conversation", "connection-test", "memory"]).optional(),
        page: z.coerce.number().int().min(1).max(1000000).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(10),
    })
    .strict();
export class UsageService {
    /** 初始化实例依赖与状态。 */
    constructor(private readonly repository: UsageRepository) {}

    /** 初始化依赖与当前状态。 */
    initialize(): Promise<void> {
        return this.repository.initialize();
    }

    /** 创建绑定 Run/模型的 LangChain 用量回调。 */
    collector(binding: UsageBinding, budget?: UsageBudgetGuard): UsageCollector {
        return new UsageCollector(this.repository, binding, budget);
    }

    /** 校验查询参数、授权范围并返回含零填充 trend 的报表。 */
    async report(
        input: TokenUsageQuery | Record<string, unknown>,
        principal: VerifiedPrincipal,
    ): Promise<TokenUsageReport> {
        const parsed = schema.safeParse(input);
        if (!parsed.success)
            throw new ServiceError("INVALID_INPUT", "请检查统计日期、维度和分页参数。", 400);
        const q = parsed.data,
            isAdmin = principal.permissionScopes.includes("platform:admin");
        if (q.scope === "platform" && !isAdmin)
            throw new ServiceError("FORBIDDEN", "平台用量统计需要管理员权限。", 403);
        if (q.scope === "self" && q.userId && q.userId !== principal.id)
            throw new ServiceError("FORBIDDEN", "只能查询当前用户的 Token 用量。", 403);
        const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
        const to = q.to ?? today,
            from =
                q.from ??
                new Date(Date.parse(to + "T00:00:00Z") - 29 * 86400000).toISOString().slice(0, 10);
        const start = new Date(from + "T00:00:00+08:00").toISOString(),
            end = new Date(Date.parse(to + "T00:00:00+08:00") + 86400000).toISOString();
        const days = (Date.parse(end) - Date.parse(start)) / 86400000;
        if (days < 1 || days > 366)
            throw new ServiceError(
                "INVALID_INPUT",
                "统计范围应为 1 至 366 天，开始日期不能晚于结束日期。",
                400,
            );
        const report = await this.repository.query({
            tenantId: principal.tenantId,
            ...(q.scope === "self" ? { ownerId: principal.id } : {}),
            platform: q.scope === "platform",
            ...q,
            from,
            to,
            start,
            end,
        });
        // Zero-fill empty time buckets; unknown calls remain visibly separate from known tokens.
        const pointMap = new Map(report.trend.map((p) => [p.key, p]));
        const cursor = new Date(from + "T00:00:00Z"),
            last = new Date(to + "T00:00:00Z");
        if (q.interval === "week")
            cursor.setUTCDate(cursor.getUTCDate() - ((cursor.getUTCDay() + 6) % 7));
        if (q.interval === "month") cursor.setUTCDate(1);
        const trend = [];
        while (cursor <= last) {
            const key = cursor.toISOString().slice(0, 10);
            trend.push(
                pointMap.get(key) ?? {
                    key,
                    label: key,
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
                },
            );
            if (q.interval === "month") cursor.setUTCMonth(cursor.getUTCMonth() + 1);
            else cursor.setUTCDate(cursor.getUTCDate() + (q.interval === "week" ? 7 : 1));
        }
        return { ...report, trend };
    }
}
