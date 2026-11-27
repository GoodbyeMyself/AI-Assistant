/**
 * AG-UI 事件驱动的聊天 Reducer。
 * 将 Run 生命周期、流式正文、工具步骤、Evidence/View 与审批中断归并到消息列表。
 */

import {
    ATTACHMENT_READ_EVENT_NAME,
    RUN_COMMENTARY_EVENT_NAME,
    EVIDENCE_ADDED_EVENT_NAME,
    EventType,
    VIEW_CREATED_EVENT_NAME,
    assistantViewSchema,
    a2uiFormSchema,
    enterpriseAssistantCustomEventSchema,
    getAgUiEventCursor,
} from "@assistant/contracts";

import type { ChatAction, ChatState, PublicExecutionStep } from "./types.js";
import { linkExecutionContinuations } from "./continuations.js";

export const initialChatState: ChatState = {
    messages: [],
    seenEventIds: new Set(),
    activeRunId: undefined,
};

const publicToolLabels: Readonly<Record<string, string>> = {
    data_map_search_objects: "搜索业务数据对象",
    data_quality_get_trend: "查询数据质量趋势",
};

/** 将工具名称转换为公开执行步骤的标题与说明。 */
function publicToolStep(value: unknown): Pick<PublicExecutionStep, "title" | "detail"> {
    const toolName = typeof value === "string" ? value : "";
    return {
        title: publicToolLabels[toolName] ?? "调用受控业务能力",
        ...(toolName ? { detail: `业务能力 · ${toolName}` } : {}),
    };
}

/** 从工具返回内容中读取成功或错误状态。 */
function toolResultStatus(content: unknown): "success" | "error" {
    if (typeof content !== "string") return "error";
    try {
        const parsed = JSON.parse(content) as unknown;
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return "error";
        return (parsed as Record<string, unknown>)["status"] === "completed" ? "success" : "error";
    } catch {
        return "error";
    }
}

/** 从工具返回内容中提取有界的工具名称。 */
function toolResultName(content: unknown): string | undefined {
    if (typeof content !== "string") return undefined;
    try {
        const value = JSON.parse(content) as unknown;
        if (typeof value !== "object" || value === null || !("toolName" in value)) return undefined;
        return typeof value.toolName === "string" &&
            value.toolName.length > 0 &&
            value.toolName.length <= 200
            ? value.toolName
            : undefined;
    } catch {
        return undefined;
    }
}

/** 更新当前会话中最后一条助手消息；流式内容与执行步骤均挂在其上。 */
function updateLastAssistant(
    state: ChatState,
    update: (message: ChatState["messages"][number]) => ChatState["messages"][number],
): ChatState["messages"] {
    const index = state.messages.findLastIndex((message) => message.role === "assistant");
    if (index < 0) return state.messages;
    return state.messages.map((message, current) =>
        current === index ? update(message) : message,
    );
}

/** 按 step.key 合并执行步骤，避免同一工具或 Run 占位重复追加。 */
function upsertStep(
    steps: PublicExecutionStep[],
    step: PublicExecutionStep,
): PublicExecutionStep[] {
    const index = steps.findIndex((item) => item.key === step.key);
    return index < 0
        ? [...steps, step]
        : steps.map((item, current) => (current === index ? { ...item, ...step } : item));
}

/** 仅在同一步骤有可靠的起止时间时记录耗时。 */
function stepDuration(
    steps: readonly PublicExecutionStep[],
    key: string,
    endedAtMs: number | undefined,
): { durationMs?: number } {
    const startedAtMs = steps.find((step) => step.key === key)?.startedAtMs;
    if (startedAtMs === undefined || endedAtMs === undefined) return {};

    const durationMs = endedAtMs - startedAtMs;
    return Number.isSafeInteger(durationMs) && durationMs >= 0 ? { durationMs } : {};
}

/**
 * 聊天 UI 状态归约器：本地 optimistic 消息与 AG-UI SSE 事件共用同一结构。
 */
export function chatReducer(state: ChatState, action: ChatAction): ChatState {
    if (action.type === "reset") return { ...initialChatState, messages: action.messages };

    if (action.type === "prepend-history") {
        const existing = new Set(state.messages.map((message) => message.id));
        return {
            ...state,
            messages: linkExecutionContinuations([
                ...action.messages.filter((message) => !existing.has(message.id)),
                ...state.messages,
            ]),
        };
    }

    if (action.type === "submit")
        return {
            messages: [
                ...state.messages,
                action.user,
                {
                    ...action.assistant,
                    executionSteps: [
                        {
                            key: "run",
                            title:
                                action.user.content.trim() === "/compact"
                                    ? "正在压缩上下文"
                                    : "正在分析请求",
                            status: "loading",
                        },
                    ],
                },
            ],
            seenEventIds: new Set(),
            activeRunId: action.runId,
        };
    if (action.type === "run-bound")
        return {
            ...state,
            activeRunId: action.runId,
            // 附件草稿在本地消息上也需要真实 Run ID，无需等待历史记录刷新。
            messages: state.messages.map((message) =>
                message.id === action.userMessageId ? { ...message, runId: action.runId } : message,
            ),
        };

    // 审批卡片提交中/已决状态仅更新 UI，不触发新 Run。
    if (action.type === "approval-status")
        return {
            ...state,
            messages: state.messages.map((message) => ({
                ...message,
                approvals: message.approvals.map((approval) =>
                    approval.id === action.interruptId && approval.runId === action.interruptRunId
                        ? { ...approval, status: action.status }
                        : approval,
                ),
            })),
        };
    // 中断恢复：保留父 Run 上的审批记录，并追加一条带 resumedFromRunId 的新助手占位。
    if (action.type === "resume-bound") {
        const parent = state.messages.find((message) =>
            message.approvals.some(
                (approval) =>
                    approval.id === action.interruptId && approval.runId === action.interruptRunId,
            ),
        );
        return {
            ...state,
            activeRunId: action.runId,
            messages: [
                ...state.messages.map((message) => ({
                    ...message,
                    ...(message === parent ? { runId: action.interruptRunId } : {}),
                    approvals: message.approvals.map((approval) =>
                        approval.id === action.interruptId &&
                        approval.runId === action.interruptRunId
                            ? { ...approval, status: action.decision }
                            : approval,
                    ),
                })),
                {
                    ...action.assistant,
                    runId: action.runId,
                    resumedFromRunId: action.interruptRunId,
                    ...(parent?.sessionId ? { sessionId: parent.sessionId } : {}),
                    executionSteps: [{ key: "run", title: "正在继续执行", status: "loading" }],
                },
            ],
        };
    }
    if (action.type === "failed")
        return {
            ...state,
            activeRunId: undefined,
            messages: updateLastAssistant(state, (message) => ({
                ...message,
                content: message.content || action.message,
                status: "error",
                executionSteps: upsertStep(message.executionSteps, {
                    key: "run",
                    title: "执行失败",
                    detail:
                        message.status === "error"
                            ? (message.executionSteps.find((step) => step.key === "run")?.detail ??
                              action.message)
                            : action.message,
                    status: "error",
                }),
            })),
        };
    if (action.type === "cancelled")
        return {
            ...state,
            activeRunId: undefined,
            messages: updateLastAssistant(state, (message) => ({
                ...message,
                status: "abort",
                executionSteps: upsertStep(message.executionSteps, {
                    key: "run",
                    title: "已取消",
                    status: "error",
                }),
            })),
        };

    const { event } = action;

    // 同一 AG-UI 游标只处理一次，避免 SSE 重连或重复投递导致步骤/正文翻倍。
    const eventId = getAgUiEventCursor(event);
    if (state.seenEventIds.has(eventId)) return state;
    const seenEventIds = new Set(state.seenEventIds).add(eventId);
    // 仅已接受且未重复的执行事件推进等待标记，SSE 心跳不经过此入口。
    let messages = updateLastAssistant(state, (message) => ({
        ...message,
        progressEventId: eventId,
    }));
    let activeRunId = state.activeRunId;
    const timingStart = event.timestamp === undefined ? {} : { startedAtMs: event.timestamp };
    if (event.type === EventType.RUN_STARTED) {
        messages = updateLastAssistant({ ...state, messages }, (message) => ({
            ...message,
            executionSteps: upsertStep(message.executionSteps, {
                key: "run",
                title:
                    message.executionSteps.find((step) => step.key === "run")?.title ??
                    "正在分析请求",
                status: "loading",
                ...timingStart,
            }),
        }));
    }
    if (event.type === EventType.TEXT_MESSAGE_CONTENT) {
        messages = updateLastAssistant({ ...state, messages }, (message) => ({
            ...message,
            content: message.content + event.delta,
        }));
    }
    if (event.type === EventType.TOOL_CALL_START) {
        messages = updateLastAssistant({ ...state, messages }, (message) => ({
            ...message,
            executionSteps: upsertStep(message.executionSteps, {
                key: `tool:${event.toolCallId}`,
                ...publicToolStep(event.toolCallName),
                status: "loading",
                ...timingStart,
            }),
        }));
    }
    if (event.type === EventType.TOOL_CALL_RESULT) {
        const toolName = toolResultName(event.content);
        messages = updateLastAssistant({ ...state, messages }, (message) => ({
            ...message,
            executionSteps: upsertStep(message.executionSteps, {
                key: `tool:${event.toolCallId}`,
                ...(toolName ? publicToolStep(toolName) : {}),
                title:
                    message.executionSteps.find((step) => step.key === `tool:${event.toolCallId}`)
                        ?.title ?? publicToolStep(toolName).title,
                status: toolResultStatus(event.content),
                ...stepDuration(
                    message.executionSteps,
                    `tool:${event.toolCallId}`,
                    event.timestamp,
                ),
            }),
        }));
    }
    if (event.type === EventType.SUBAGENT_STARTED) {
        messages = updateLastAssistant({ ...state, messages }, (message) => ({
            ...message,
            executionSteps: upsertStep(message.executionSteps, {
                key: `subagent:${event.subagentRunId}`,
                title: "协作智能体处理",
                detail: event.name,
                status: "loading",
                ...timingStart,
            }),
        }));
    }
    if (event.type === EventType.SUBAGENT_FINISHED) {
        messages = updateLastAssistant({ ...state, messages }, (message) => ({
            ...message,
            executionSteps: upsertStep(message.executionSteps, {
                key: `subagent:${event.subagentRunId}`,
                title: "协作智能体处理",
                detail: event.subagentRunId,
                status: event.outcome?.type === "suspended" ? "loading" : "success",
                ...(event.outcome?.type === "suspended"
                    ? {}
                    : stepDuration(
                          message.executionSteps,
                          `subagent:${event.subagentRunId}`,
                          event.timestamp,
                      )),
            }),
        }));
    }
    if (event.type === EventType.CUSTOM) {
        // 平台自定义事件：Evidence 引用与结构化 View 挂载到当前助手消息。
        const parsed = enterpriseAssistantCustomEventSchema.safeParse({
            type: event.type,
            name: event.name,
            value: event.value as unknown,
        });
        if (parsed.success && parsed.data.name === RUN_COMMENTARY_EVENT_NAME) {
            const { text, kind } = parsed.data.value;
            messages = updateLastAssistant({ ...state, messages }, (message) => ({
                ...message,
                executionSteps: upsertStep(message.executionSteps, {
                    key: kind ? `commentary:${kind}:${eventId}` : `commentary:${eventId}`,
                    title: text,
                    status: "success",
                }),
            }));
        }
        if (parsed.success && parsed.data.name === ATTACHMENT_READ_EVENT_NAME) {
            const { attachmentId, name, outcome } = parsed.data.value;
            const descriptions = {
                reading: "正在读取附件",
                ocr: "OCR 已完成",
                extracted: "已提取文本",
                cached: "已读取已有提取结果",
                unreadable: "未读取到可用内容",
            };
            messages = updateLastAssistant({ ...state, messages }, (message) => ({
                ...message,
                executionSteps: upsertStep(message.executionSteps, {
                    key: `attachment:${attachmentId}`,
                    title: name,
                    status: outcome === "reading" ? "loading" : "success",
                    detail: descriptions[outcome],
                }),
            }));
        }
        if (parsed.success && parsed.data.name === EVIDENCE_ADDED_EVENT_NAME) {
            const { referenceId } = parsed.data.value;
            messages = updateLastAssistant({ ...state, messages }, (message) => ({
                ...message,
                evidenceIds: message.evidenceIds.includes(referenceId)
                    ? message.evidenceIds
                    : [...message.evidenceIds, referenceId],
            }));
        }
        if (parsed.success && parsed.data.name === VIEW_CREATED_EVENT_NAME) {
            const view = assistantViewSchema.parse(parsed.data.value);
            messages = updateLastAssistant({ ...state, messages }, (message) => ({
                ...message,
                views: [...message.views, view],
            }));
        }
    }
    if (event.type === EventType.RUN_FINISHED) {
        // Run 结束：映射取消/中断/表单等待，并将 interrupt 转为待处理审批。
        const cancelled = event.outcome?.type === "cancelled";
        const interrupts =
            event.outcome?.type === "interrupt" ? event.outcome.interrupts : undefined;
        const interrupted = interrupts !== undefined;
        messages = updateLastAssistant({ ...state, messages }, (message) => ({
            ...message,
            status: cancelled ? "abort" : "success",
            approvals:
                interrupts === undefined
                    ? message.approvals
                    : interrupts.map((interrupt) => ({
                          id: interrupt.id,
                          runId: event.runId,
                          reason: interrupt.reason,
                          ...(interrupt.toolCallId === undefined
                              ? {}
                              : { toolCallId: interrupt.toolCallId }),
                          ...(interrupt.message === undefined
                              ? {}
                              : { message: interrupt.message }),
                          ...(interrupt.expiresAt === undefined
                              ? {}
                              : { expiresAt: interrupt.expiresAt }),
                          ...(interrupt.reason === "a2ui_form"
                              ? {
                                    form: a2uiFormSchema.parse(
                                        interrupt.metadata?.["a2uiForm"] as unknown,
                                    ),
                                }
                              : {}),
                          status: "pending" as const,
                      })),
            executionSteps: upsertStep(message.executionSteps, {
                key: "run",
                title: cancelled
                    ? "已取消"
                    : interrupts?.some((item) => item.reason === "a2ui_form")
                      ? "等待填写表单"
                      : interrupted
                        ? "等待你的确认"
                        : "分析完成",
                status: cancelled ? "error" : interrupted ? "pending" : "success",
                ...stepDuration(message.executionSteps, "run", event.timestamp),
            }),
        }));
        activeRunId = undefined;
    }
    if (event.type === EventType.RUN_ERROR) {
        // 部分错误码可向用户展示原文；其余保留已有正文，避免泄露内部细节。
        const safePublicMessage =
            event.code === "MCP_BUSINESS_REJECTED" ||
            event.code === "MCP_AUTH_REQUIRED" ||
            event.code === "GRAPH_RECURSION_LIMIT" ||
            event.code === "SENSITIVE_DATA_BLOCKED" ||
            event.code === "MCP_CONFIGURATION_CHANGED" ||
            event.code === "MODEL_CONFIGURATION_CHANGED" ||
            event.code === "MODEL_UNAVAILABLE";
        messages = updateLastAssistant({ ...state, messages }, (message) => ({
            ...message,
            content: safePublicMessage
                ? event.message
                : message.content || "Agent 执行失败，请重试。",
            status: "error",
            executionSteps: upsertStep(message.executionSteps, {
                key: "run",
                title: "执行失败",
                // 票证续期指引已在对话正文显示，执行详情无需重复。
                ...(event.code === undefined || event.code === "MCP_AUTH_REQUIRED"
                    ? {}
                    : { detail: safePublicMessage ? event.message : event.code }),
                status: "error",
                ...stepDuration(message.executionSteps, "run", event.timestamp),
            }),
        }));
        activeRunId = undefined;
    }
    return {
        messages:
            event.type === EventType.TOOL_CALL_RESULT
                ? // 工具结果到达后，尝试把跨 Run 恢复链上的步骤状态关联起来。
                  linkExecutionContinuations(messages)
                : messages,
        seenEventIds,
        activeRunId,
    };
}
