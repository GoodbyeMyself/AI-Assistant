/** Token 用量报表查询参数与聚合结果 DTO（scope 受平台/租户权限约束）。 */
export interface TokenUsageTotals {
    calls: number;
    knownCalls: number;
    unknownCalls: number;
    failedCalls: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    cachedInputTokens: number;
    cacheReportedCalls: number;
    reasoningTokens: number;
}
export interface TokenUsageGroup extends TokenUsageTotals {
    key: string;
    label: string;
}
export interface TokenUsageCall {
    id: string;
    parentCallId?: string;
    tenantId: string;
    userId: string;
    userName: string;
    sessionId?: string;
    runId?: string;
    source: "conversation" | "connection-test" | "memory";
    modelId: string;
    modelVersion: string;
    modelName: string;
    provider: string;
    model: string;
    startedAt: string;
    finishedAt?: string;
    outcome: "running" | "succeeded" | "failed" | "cancelled" | "unknown";
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    cachedInputTokens?: number;
    reasoningTokens?: number;
}
export interface TokenUsageQuery {
    /** 默认 self（含管理员查本人）；platform 范围需 platform:admin。 */
    scope?: "self" | "platform";
    from?: string;
    to?: string;
    interval?: "day" | "week" | "month";
    modelId?: string;
    userId?: string;
    source?: "conversation" | "connection-test" | "memory";
    page?: number;
    pageSize?: number;
}
export interface TokenUsageReport {
    timezone: "Asia/Shanghai";
    scope: "tenant" | "self" | "platform";
    from: string;
    to: string;
    interval: "day" | "week" | "month";
    totals: TokenUsageTotals;
    trend: TokenUsageGroup[];
    models: TokenUsageGroup[];
    users: TokenUsageGroup[];
    modelOptions: { id: string; name: string }[];
    userOptions: { id: string; name: string }[];
    details: TokenUsageCall[];
    page: number;
    pageSize: number;
    detailCount: number;
}
