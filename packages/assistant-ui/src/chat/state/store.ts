/** 共享聊天状态与事件归并；本文件实现 store.ts。 */

import {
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

/** 更新末条助手。 */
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

/** 提供upsert步骤。 */
function upsertStep(
    steps: PublicExecutionStep[],
    step: PublicExecutionStep,
): PublicExecutionStep[] {
    const index = steps.findIndex((item) => item.key === step.key);
    return index < 0
        ? [...steps, step]
        : steps.map((item, current) => (current === index ? { ...item, ...step } : item));
}

/** 提供chatReducer。 */
export function chatReducer(state: ChatState, action: ChatAction): ChatState {
    if (action.type === "reset") return { ...initialChatState, messages: action.messages };
    if (action.type === "submit")
        return {
            messages: [
                ...state.messages,
                action.user,
                {
                    ...action.assistant,
                    executionSteps: [{ key: "run", title: "正在分析请求", status: "loading" }],
                },
            ],
            seenEventIds: new Set(),
            activeRunId: action.runId,
        };
    if (action.type === "run-bound") return { ...state, activeRunId: action.runId };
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
    const eventId = getAgUiEventCursor(event);
    if (state.seenEventIds.has(eventId)) return state;
    const seenEventIds = new Set(state.seenEventIds).add(eventId);
    let messages = state.messages;
    let activeRunId = state.activeRunId;
    if (event.type === EventType.TEXT_MESSAGE_CONTENT) {
        messages = updateLastAssistant(state, (message) => ({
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
            }),
        }));
    }
    if (event.type === EventType.CUSTOM) {
        const parsed = enterpriseAssistantCustomEventSchema.safeParse({
            type: event.type,
            name: event.name,
            value: event.value as unknown,
        });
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
            }),
        }));
        activeRunId = undefined;
    }
    if (event.type === EventType.RUN_ERROR) {
        const safePublicMessage =
            event.code === "MCP_BUSINESS_REJECTED" ||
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
                ...(event.code === undefined
                    ? {}
                    : { detail: safePublicMessage ? event.message : event.code }),
                status: "error",
            }),
        }));
        activeRunId = undefined;
    }
    return {
        messages:
            event.type === EventType.TOOL_CALL_RESULT
                ? linkExecutionContinuations(messages)
                : messages,
        seenEventIds,
        activeRunId,
    };
}
