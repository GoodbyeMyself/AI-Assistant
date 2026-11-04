/** HTTP 请求与可信身份处理；本文件实现 run-traces.ts。 */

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
    kind: "chain" | "model" | "tool";
    name: string;
    startedAt: string;
    finishedAt?: string;
    status: "running" | "completed" | "failed" | "interrupted" | "unknown";
    input: TracePayloadInfo;
    output?: TracePayloadInfo;
    errorCode?: string;
    errorStatus?: number;
    usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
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
