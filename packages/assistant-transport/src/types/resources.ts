/** Transport 层使用的会话、消息、Run 与 Evidence DTO；契约类型自 @assistant/contracts 再导出。 */

import type {
    AssistantEvent,
    AssistantView,
    A2uiForm,
    AttachmentSummary,
} from "@assistant/contracts";

/** 会话摘要；status 反映归档/删除，不含消息正文。 */
export interface SessionDto {
    id: string;
    title: string;
    modelId?: string;
    mode: "assistant" | "standalone";
    status: "active" | "archived" | "deleted";
    createdAt: string;
}

export type { SessionPageOptions } from "@assistant/contracts";

/** 会话列表游标分页结果。 */
export interface SessionPageDto {
    items: SessionDto[];
    hasMore: boolean;
    nextCursor?: string;
}

/** MCP Tool 调用防护审计单条记录（脱敏/拦截结果）。 */
export interface ProtectionAuditRecord {
    id: string;
    timestamp: string;
    tool: string;
    policyDigest: string;
    /** 平台摘要中规则快照的可用状态。 */
    snapshotStatus: "present" | "redacted" | "missing";
    policySnapshot?: {
        version: string;
        rules: { target: string; action: string; description: string }[];
    };
    serverId: string;
    serverName: string;
    status: "processed" | "blocked";
    removed: number;
    masked: number;
}

/** 平台审计来源及最近一次同步状态。 */
export interface ProtectionAuditSource {
    serverId: string;
    name: string;
    status: "ready" | "pending" | "delayed" | "disabled" | "removed";
    canRetry: boolean;
    lastSyncedAt?: string;
    pendingCount?: number;
    oldestPendingAt?: string;
    errorCode?: "AUDIT_SOURCE_CHANGED" | "AUDIT_SYNC_FAILED";
}

/** 防护审计列表筛选条件。 */
export interface ProtectionAuditQuery {
    serverId?: string;
    limit?: number;
    before?: string;
    tool?: string;
    status?: "processed" | "blocked";
    from?: string;
    to?: string;
}

/**
 * 会话消息（面向 UI 的公开字段）。
 * 不含 Tool 参数、原始结果或内部 Prompt；Evidence 仅保留 opaque reference。
 */
export interface MessageDto {
    /** 可选的执行事件摘要；同样不包含敏感 Tool 载荷。 */
    executionEvents?: readonly AssistantEvent[];
    executionRecorded?: boolean;
    runDurationMs?: number;
    runStatus?: RunDto["status"];
    resumedFromRunId?: string;
    attachments?: readonly AttachmentSummary[];
    id: string;
    sessionId: string;
    runId: string;
    role: "user" | "assistant";
    content: string;
    evidenceRefs: readonly string[];
    createdAt: string;
    views?: readonly AssistantView[];
}

/** Run 中断待用户决策（如 Tool 审批、A2UI 表单）。 */
export interface PendingInterruptDto {
    id: string;
    toolCallId?: string;
    runId: string;
    reason: string;
    message?: string;
    expiresAt?: string;
    form?: A2uiForm;
}

/** 会话消息列表；pendingInterrupts 与 items 并列返回便于 Shell 渲染审批态。 */
export interface MessageListDto {
    items: MessageDto[];
    pendingInterrupts?: PendingInterruptDto[];
    nextCursor?: string;
}

/**
 * Agent Run 状态。
 * id / runId 兼容不同 API 版本字段名；eventsUrl 供调试或非 SDK 消费。
 */
export interface RunDto {
    id?: string;
    runId?: string;
    sessionId: string;
    status: "queued" | "running" | "interrupted" | "completed" | "failed" | "cancelled";
    eventsUrl?: string;
    agUiEventsUrl?: string;
    errorCode?: string;
}

/**
 * Evidence 解析结果；referenceId 与 resolveEvidence 请求一致。
 * result 等内容以服务端当前主体权限为准，客户端不得缓存为授权依据。
 */
export interface EvidenceDto {
    referenceId: string;
    source: { type: string; id?: string; name?: string; title?: string };
    collectedAt?: string;
    dataScope?: Record<string, unknown>;
    execution?: {
        serverId: string;
        toolName: string;
        schemaDigest: string;
        resultDigest: string;
        sensitivePolicyVersion?: string;
    };
    verification?: "matched";
    verifiedAt?: string;
    result?: Record<string, unknown>;
    scope?: Record<string, unknown>;
    timeRange?: Record<string, unknown>;
    methodology?: string;
    retrievedAt?: string;
}

/** 当前用户保存的单次 Run 反馈。 */
export interface RunFeedback {
    runId: string;
    rating: "up" | "down";
    note: string;
    createdAt: string;
}

/** 管理台反馈列表项，提供追踪定位及失败分类。 */
export interface RunFeedbackReview extends RunFeedback {
    tenantId: string;
    sessionId: string;
    status: string;
    errorCode: string | null;
}
