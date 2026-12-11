/** Run 执行追踪摘要、Span 分页及保留/导出/清理治理 DTO。 */
export interface TracePayloadInfo {
    state: "captured" | "blocked" | "oversized" | "disabled" | "expired";
    bytes?: number;
    digest?: string;
    expiredAt?: string;
    keyId?: string;
}

export interface RunTraceSpan {
    id: string;
    runId: string;
    parentId?: string;
    toolCallId?: string;
    serverId?: string;
    toolName?: string;
    schemaDigest?: string;
    inputStage?: "tool-request" | "mcp-invocation";
    kind: "chain" | "model" | "tool" | "input";
    /** 真实输入事件的来源类型，正文仅通过受控接口读取。 */
    inputRole?: "user" | "context";
    name: string;
    startedAt: string;
    finishedAt?: string;
    /** 官方流式回调首次非空片段的服务端时间。 */
    firstTokenAt?: string;
    /** 同一 Run 内由服务端回调分配的开始顺序，解决毫秒时间相同的排序。 */
    sequence?: number;
    status: "running" | "completed" | "failed" | "interrupted" | "unknown";
    input: TracePayloadInfo;
    output?: TracePayloadInfo;
    errorCode?: string;
    errorStatus?: number;
    usage?: {
        inputTokens: number;
        outputTokens: number;
        totalTokens: number;
        cachedInputTokens?: number;
        reasoningTokens?: number;
    };
}

export interface RunTraceSummary {
    sessionTitle: string;
    sessionStatus: "active" | "archived" | "deleted";
    id: string;
    sessionId: string;
    ownerId: string;
    modelConfigVersion: string;
    contextSnapshotId: string;
    mcpConfigVersion?: string;
    resumedFromRunId?: string;
    createdAt: string;
    status: "queued" | "running" | "interrupted" | "completed" | "failed" | "cancelled";
}

export interface RunTracePage {
    total?: number;
    items: RunTraceSummary[];
    nextCursor?: string;
}

export interface RunTraceDetail {
    run: RunTraceSummary;
    spans: RunTraceSpan[];
    nextCursor?: string;
    canReadContent: boolean;
}

export interface TraceGovernancePolicy {
    payloadRetentionDays: number;
    cleanupBatchSize: number;
    canExport: boolean;
    canReadContent: boolean;
    canCleanup: boolean;
}

export interface TraceCleanupPlan {
    id: string;
    cutoff: string;
    expiresAt: string;
    retentionDays: number;
    spanCount: number;
    payloadCount: number;
    bytes: number;
    hasMore: boolean;
    confirmationDigest: string;
}

export interface TraceCleanupResult {
    id: string;
    completedAt: string;
    spanCount: number;
    payloadCount: number;
    bytes: number;
}

export interface TraceExportDocument {
    payload: {
        formatVersion: "1";
        exportedAt: string;
        includesContent: boolean;
        run: RunTraceSummary;
        spans: (RunTraceSpan & { inputContent?: unknown; outputContent?: unknown })[];
    };
    checksum: { algorithm: "sha256"; value: string };
}
