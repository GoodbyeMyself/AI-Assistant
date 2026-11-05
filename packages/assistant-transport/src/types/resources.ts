/** 资源模块，负责 src/types 下的实现。 */

import type {
    AssistantEvent,
    AssistantView,
    A2uiForm,
    AttachmentSummary,
} from "@assistant/contracts";

export interface SessionDto {
    id: string;
    title: string;
    modelId?: string;
    mode: "assistant" | "standalone";
    status: "active" | "archived" | "deleted";
    createdAt: string;
}

export type { SessionPageOptions } from "@assistant/contracts";
export interface SessionPageDto {
    items: SessionDto[];
    hasMore: boolean;
    nextCursor?: string;
}

export interface ProtectionAuditRecord {
    id: string;
    timestamp: string;
    tool: string;
    policyDigest: string;
    /** Historical MCP-owned display metadata; never grants permissions. */
    policySnapshot: {
        version: string;
        rules: { target: string; action: string; description: string }[];
    };
    status: "processed" | "blocked";
    removed: number;
    masked: number;
    actorRef: string;
}
export interface ProtectionAuditQuery {
    serverId?: string;
    limit?: number;
    before?: string;
    tool?: string;
    status?: "processed" | "blocked";
    from?: string;
    to?: string;
}

export interface MessageDto {
    /** Public metadata only; no tool arguments, results or internal prompts. */
    executionEvents?: readonly AssistantEvent[];
    executionRecorded?: boolean;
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

export interface PendingInterruptDto {
    id: string;
    toolCallId?: string;
    runId: string;
    reason: string;
    message?: string;
    expiresAt?: string;
    form?: A2uiForm;
}

export interface MessageListDto {
    items: MessageDto[];
    pendingInterrupts?: PendingInterruptDto[];
}

export interface RunDto {
    id?: string;
    runId?: string;
    sessionId: string;
    status: "queued" | "running" | "interrupted" | "completed" | "failed" | "cancelled";
    eventsUrl?: string;
    agUiEventsUrl?: string;
    errorCode?: string;
}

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
