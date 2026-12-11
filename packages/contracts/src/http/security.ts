/**
 * 平台运行保护与预算策略 Zod schema 及当日用量状态 DTO 形状。
 *
 * 硬上限不可由浏览器关闭；Token 预算与供应商上报的实际用量是不同计量维度。
 */
import { z } from "zod";

// 硬顶不可在浏览器侧关闭；预算单位与供应商上报的实际 Token 用量分离计量。
export const securityPolicySchema = z
    .object({
        paused: z.boolean().default(false),
        runsPerMinute: z.number().int().min(1).max(60).default(5),
        userConcurrency: z.number().int().min(1).max(5).default(1),
        platformConcurrency: z.number().int().min(1).max(50).default(5),
        userDailyTokens: z.number().int().min(1000).max(100_000_000).default(1_000_000),
        tenantDailyTokens: z.number().int().min(1000).max(1_000_000_000).default(5_000_000),
        platformDailyTokens: z.number().int().min(1000).max(10_000_000_000).default(10_000_000),
        timezone: z.enum(["Asia/Shanghai", "UTC"]).default("Asia/Shanghai"),
        maxInputBytes: z.number().int().min(4096).max(1_048_576).default(262144),
        maxOutputTokens: z.number().int().min(128).max(32768).default(2048),
        maxModelCallsPerRun: z.number().int().min(1).max(20).default(10),
        maxToolCallsPerRun: z.number().int().min(1).max(50).default(12),
        runTimeoutMs: z.number().int().min(5000).max(300000).default(120000),
        rejectionAlertThreshold: z.number().int().min(1).max(10000).default(10),
        alertPercent: z.number().int().min(1).max(100).default(80),
        userOverrides: z
            .array(
                z
                    .object({
                        tenantId: z.string().trim().min(1).max(200),
                        userId: z.string().trim().min(1).max(200),
                        dailyTokens: z.number().int().min(1000).max(100_000_000),
                    })
                    .strict(),
            )
            .max(200)
            .default([]),
    })
    .strict()
    .superRefine((p, ctx) => {
        const keys = p.userOverrides.map((v) => JSON.stringify([v.tenantId, v.userId]));

        if (new Set(keys).size !== keys.length)
            ctx.addIssue({ code: "custom", message: "用户额度重复。" });
        if (p.userConcurrency > p.platformConcurrency)
            ctx.addIssue({ code: "custom", message: "用户并发不能超过平台并发。" });
    });
export type SecurityPolicy = z.output<typeof securityPolicySchema>;
export const securityConfigurationSchema = z
    .object({ revision: z.number().int().nonnegative(), policy: securityPolicySchema })
    .strict();
export type SecurityConfiguration = z.output<typeof securityConfigurationSchema>;
export interface SecurityBudgetTotals {
    actualTokens: number;
    reservedTokens: number;
    unknownTokens: number;
    chargedTokens: number;
    calls: number;
    unknownCalls: number;
}
export interface SecurityStatus {
    day: string;
    timezone: SecurityPolicy["timezone"];
    paused: boolean;
    user: SecurityBudgetTotals & { limit: number; remaining: number };
    tenant?: SecurityBudgetTotals & { limit: number; remaining: number };
    platform?: SecurityBudgetTotals & { limit: number; remaining: number };
    activeUserRuns: number;
    activePlatformRuns?: number;
    rejectedRequests: number;
    alert: boolean;
    alerts: string[];
}
