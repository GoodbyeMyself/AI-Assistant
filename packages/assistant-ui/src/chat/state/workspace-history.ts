/** 工作区历史消息与待处理审批的恢复投影，不触发恢复或业务操作。 */
import type { MessageListDto } from "@assistant/assistant-transport";
import type { ApprovalRequest, ChatMessage } from "./types.js";
import { restoreHistoryMessages } from "./history.js";

/**
 * 将服务端消息列表 DTO 转为 Reducer 消息，
 * 并把尚未结束的 interrupt 挂到对应助手消息或补一条占位。
 */
export function toMessages(result: MessageListDto): ChatMessage[] {
    const messages = restoreHistoryMessages(result.items);
    const pending = result.pendingInterrupts ?? [];
    if (pending.length === 0) return messages;

    const approvals: ApprovalRequest[] = pending.map((interrupt) => ({
        id: interrupt.id,
        runId: interrupt.runId,
        reason: interrupt.reason,
        ...(interrupt.toolCallId === undefined ? {} : { toolCallId: interrupt.toolCallId }),
        ...(interrupt.message === undefined ? {} : { message: interrupt.message }),
        ...(interrupt.expiresAt === undefined ? {} : { expiresAt: interrupt.expiresAt }),
        ...(interrupt.form === undefined ? {} : { form: interrupt.form }),
        status: "pending",
    }));
    const lastAssistantIndex = messages.findLastIndex(
        (message) =>
            message.role === "assistant" && pending.some((item) => item.runId === message.runId),
    );
    if (lastAssistantIndex >= 0)
        return messages.map((message, index) =>
            index === lastAssistantIndex ? { ...message, approvals } : message,
        );

    // 历史里找不到对应 Run 的助手气泡时，单独插入一条仅含审批的占位消息。
    return [
        ...messages,
        {
            id: `approval:${approvals[0]!.id}`,
            role: "assistant",
            content: "",
            status: "success",
            executionSteps: [{ key: "run", title: "等待你的确认", status: "pending" }],
            evidenceIds: [],
            views: [],
            approvals,
        },
    ];
}
