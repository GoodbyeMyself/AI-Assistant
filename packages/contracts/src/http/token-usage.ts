/** HTTP 请求与可信身份处理；本文件实现 token-usage.ts。 */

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
    source: "conversation" | "connection-test";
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
    /** Defaults to self, including administrators. Platform requires platform:admin. */
    scope?: "self" | "platform";
    from?: string;
    to?: string;
    interval?: "day" | "week" | "month";
    modelId?: string;
    userId?: string;
    source?: "conversation" | "connection-test";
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
