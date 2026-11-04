/** HTTP 请求与可信身份处理；本文件实现 trace-operations.ts。 */

export interface TraceMetricGroup {
    key: string;
    kind: "model" | "tool";
    name: string;
    calls: number;
    failed: number;
    unknown: number;
    interrupted: number;
    durationSamples: number;
    meanMs: number | null;
    p50Ms: number | null;
    p95Ms: number | null;
    maxMs: number | null;
    tokenReportedCalls: number;
    totalTokens: number;
}
export interface TraceMetrics {
    from: string;
    to: string;
    groups: TraceMetricGroup[];
    truncated: boolean;
}
export interface TraceAlert {
    id: string;
    code: string;
    group: string;
    severity: "warning" | "critical";
    state: "open" | "acknowledged" | "resolved";
    firstSeenAt: string;
    lastSeenAt: string;
    value: number;
}
export interface TraceArchive {
    id: string;
    runId: string;
    includesContent: boolean;
    status: "building" | "ready" | "failed" | "purging" | "purged";
    createdAt: string;
    expiresAt: string;
    keyId?: string;
    digest?: string;
    bytes?: number;
}
export interface TraceKeyInventory {
    activeKeyId: string | null;
    keys: {
        id: string;
        available: boolean;
        livePayloads: number;
        archives: number;
        canRetire: boolean;
    }[];
    unknownReferences: number;
}
export interface TraceRotationPlan {
    id: string;
    activeKeyId: string;
    spanCount: number;
    payloadCount: number;
    confirmationDigest: string;
    expiresAt: string;
}
export interface TraceOperationsPolicy {
    archiveRetentionDays: number;
    canArchive: boolean;
    canExport: boolean;
    canReadContent: boolean;
    canManageAlerts: boolean;
    canRotateKeys: boolean;
    evaluation: { lastCheckedAt?: string; healthy: boolean };
}
