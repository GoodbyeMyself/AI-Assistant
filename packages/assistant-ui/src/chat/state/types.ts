/** 聊天 UI 侧消息、审批、执行步骤与 Reducer Action 的类型定义。 */

import type { AgUiEvent, AssistantView, A2uiForm, AttachmentSummary } from "@assistant/contracts";

export interface ChatMessage {
    attachments?: readonly AttachmentSummary[];
    sessionId?: string;
    runId?: string;
    resumedFromRunId?: string;
    id: string;
    role: "user" | "assistant";
    content: string;
    status: "loading" | "success" | "error" | "abort";
    /** 当前运行最后处理的执行事件游标，供等待状态按新进展重置。 */
    progressEventId?: string;
    executionSteps: PublicExecutionStep[];
    evidenceIds: string[];
    views: AssistantView[];
    approvals: ApprovalRequest[];
}

export interface ApprovalRequest {
    id: string;
    toolCallId?: string;
    runId: string;
    reason: string;
    message?: string;
    expiresAt?: string;
    form?: A2uiForm;
    status: "pending" | "submitting" | "approved" | "rejected";
}

export interface PublicExecutionStep {
    key: string;
    title: string;
    detail?: string;
    startedAtMs?: number;
    durationMs?: number;
    status: "pending" | "loading" | "success" | "error";
    interaction?: { kind: "confirmation" | "form"; status: ApprovalRequest["status"] };
    continuation?: { runId: string; outcome: "success" | "error" };
}

export interface ChatState {
    messages: ChatMessage[];
    seenEventIds: Set<string>;
    activeRunId: string | undefined;
}

export type ChatAction =
    | { type: "reset"; messages: ChatMessage[] }
    | { type: "prepend-history"; messages: ChatMessage[] }
    | { type: "submit"; user: ChatMessage; assistant: ChatMessage; runId?: string }
    | { type: "run-bound"; runId: string; userMessageId?: string }
    | {
          type: "approval-status";
          interruptId: string;
          interruptRunId: string;
          status: ApprovalRequest["status"];
      }
    | {
          type: "resume-bound";
          interruptId: string;
          interruptRunId: string;
          decision: "approved" | "rejected";
          runId: string;
          assistant: ChatMessage;
      }
    | { type: "event"; event: AgUiEvent }
    | { type: "failed"; message: string }
    | { type: "cancelled" };
