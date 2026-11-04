/** 共享聊天状态与事件归并；本文件实现 history.ts。 */

import type { MessageDto } from "@assistant/assistant-transport";
import { initialAgUiProjectionState, projectAssistantEventToAgUi } from "@assistant/contracts";
import { chatReducer, initialChatState } from "./store.js";
import type { ChatMessage, ChatState } from "./types.js";
import { linkExecutionContinuations } from "./continuations.js";

/** 恢复历史消息。 */
export function restoreHistoryMessages(messages: readonly MessageDto[]): ChatMessage[] {
    return linkExecutionContinuations(messages.map(restoreHistoryMessage));
}

/** 恢复历史消息。 */
export function restoreHistoryMessage(message: MessageDto): ChatMessage {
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
    if (message.role !== "assistant") return base;
    let state: ChatState = { ...initialChatState, messages: [base] };
    let projection = initialAgUiProjectionState;
    for (const source of message.executionEvents ?? []) {
        // Do not replay text, navigation, evidence or approvals from historical events.
        if (!source.type.startsWith("tool.") && !source.type.startsWith("subagent.")) continue;
        const projected = projectAssistantEventToAgUi(source, projection);
        projection = projected.state;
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
