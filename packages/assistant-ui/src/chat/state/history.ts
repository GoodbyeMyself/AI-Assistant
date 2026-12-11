/**
 * 将会话历史 DTO 还原为聊天 Reducer 使用的 ChatMessage，
 * 并重放已持久化的工具/子 Agent 执行事件。
 */

import type { MessageDto } from "@assistant/assistant-transport";
import { initialAgUiProjectionState, projectAssistantEventToAgUi } from "@assistant/contracts";
import { chatReducer, initialChatState } from "./store.js";
import type { ChatMessage, ChatState } from "./types.js";
import { linkExecutionContinuations } from "./continuations.js";

/** 批量还原历史消息，并关联跨 Run 的工具步骤延续。 */
export function restoreHistoryMessages(messages: readonly MessageDto[]): ChatMessage[] {
    return linkExecutionContinuations(messages.map(restoreHistoryMessage));
}

/** 单条历史消息：正文与附件来自 DTO，执行步骤由 executionEvents 重放得到。 */
export function restoreHistoryMessage(message: MessageDto): ChatMessage {
    // 与 live Reducer 结构对齐：正文/Evidence/View 来自 DTO 快照，审批历史不还原。
    const base: ChatMessage = {
        id: message.id,
        role: message.role,
        content: message.content,
        status: "success",
        executionSteps: [],
        evidenceIds: [...message.evidenceRefs],
        views: [...(message.views ?? [])],
        approvals: [],
        attachments: [...(message.attachments ?? [])],
        sessionId: message.sessionId,
        runId: message.runId,
        ...(message.resumedFromRunId ? { resumedFromRunId: message.resumedFromRunId } : {}),
    };

    // 用户消息无 executionEvents，无需重放步骤。
    if (message.role !== "assistant") return base;

    // 在单条助手消息上局部重放，避免污染全局 seenEventIds / 其它消息。
    let state: ChatState = { ...initialChatState, messages: [base] };
    let projection = initialAgUiProjectionState;

    for (const source of message.executionEvents ?? []) {
        // 历史重放只恢复附件、工具与子 Agent 步骤，不重播正文、导航、Evidence 与审批。
        if (
            source.type !== "attachment.read" &&
            source.type !== "run.commentary" &&
            !source.type.startsWith("tool.") &&
            !source.type.startsWith("subagent.")
        )
            continue;

        const projected = projectAssistantEventToAgUi(source, projection);
        projection = projected.state;

        // 与 SSE 相同走 chatReducer，保证步骤 key/标题与在线 Run 一致。
        for (const event of projected.events) state = chatReducer(state, { type: "event", event });
    }

    const restored = state.messages[0]!;
    const status = message.runStatus;
    const title =
        status === "failed"
            ? "执行失败"
            : status === "cancelled"
              ? "已取消"
              : status === "interrupted"
                ? "执行已暂停"
                : status === "running" || status === "queued"
                  ? "运行尚未结束"
                  : "分析完成";

    return {
        ...restored,
        status: status === "failed" ? "error" : status === "cancelled" ? "abort" : "success",
        executionSteps: [
            {
                key: "run",
                title,
                ...(message.runDurationMs === undefined
                    ? {}
                    : { durationMs: message.runDurationMs }),
                status:
                    status === "failed" || status === "cancelled"
                        ? "error"
                        : status === "interrupted" || status === "running" || status === "queued"
                          ? "pending"
                          : "success",
                detail:
                    message.executionRecorded === false || message.executionEvents === undefined
                        ? "未保存可恢复的执行事件，无法判断当时是否调用过工具。"
                        : status === "running" || status === "queued"
                          ? "这是已保存的执行快照，重新打开会话可更新状态。"
                          : "历史执行记录；工具完成表示调用返回，不代表业务最终成功。",
            },
            ...restored.executionSteps,
        ],
    };
}
