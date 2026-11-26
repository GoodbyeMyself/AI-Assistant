/** 工作区 Run 提交、取消与审批续跑；状态由 Shell 持有，传输经共享端口完成。 */
import type { ChatAgentPort, SessionDto } from "@assistant/assistant-transport";
import { AssistantApiError } from "@assistant/assistant-transport";
import type { RawHostContext } from "@assistant/context";
import type {
    AgUiEvent,
    AttachmentSummary,
    A2uiFormAction,
    ResumeRunRequest,
} from "@assistant/contracts";
import type { RefObject } from "react";
import type { ChatAction, ChatState, ApprovalRequest } from "../state/types.js";

interface ChatRunActionOptions {
    transport: ChatAgentPort<AgUiEvent>;
    mode: "assistant" | "standalone";
    selectedObject: { id: string; type: string; name: string } | undefined;
    getContext: (() => RawHostContext | Promise<RawHostContext>) | undefined;
    activeSessionId: string | undefined;
    activeSessionRef: RefObject<string | undefined>;
    resolvingInterrupts: RefObject<Set<string>>;
    state: ChatState;
    modelBusy: boolean;
    sessionBusy: boolean;
    createSession: () => Promise<string | undefined>;
    onRunAccepted?: (sessionId: string) => void;
    refreshSessions: () => Promise<SessionDto[]>;
    dispatch: (action: ChatAction) => void;
    setError: (error: string | undefined) => void;
}

/** 按当前渲染创建动作闭包，保留 refs 的跨渲染身份，不创建新的订阅或状态。 */
export function createChatRunActions({
    transport,
    mode,
    selectedObject,
    getContext,
    activeSessionId,
    activeSessionRef,
    resolvingInterrupts,
    state,
    modelBusy,
    sessionBusy,
    createSession,
    onRunAccepted,
    refreshSessions,
    dispatch,
    setError,
}: ChatRunActionOptions) {
    /**
     * 发送用户消息：本地 optimistic 气泡 → 上下文快照 → 创建 Run → 订阅 SSE。
     * 仅当 activeSession 仍为当前会话时才 dispatch 事件，避免切换会话后串台。
     */
    const submit = async (
        message: string,
        attachments: AttachmentSummary[] = [],
    ): Promise<boolean> => {
        if (modelBusy || sessionBusy) return false;
        setError(undefined);
        try {
            const sessionId = activeSessionId ?? (await createSession());
            if (sessionId === undefined) return false;
            const localId = crypto.randomUUID();
            dispatch({
                type: "submit",
                user: {
                    id: `user:${localId}`,
                    role: "user",
                    content: message,
                    attachments,
                    sessionId,
                    status: "success",
                    executionSteps: [],
                    evidenceIds: [],
                    views: [],
                    approvals: [],
                },
                assistant: {
                    id: `assistant:${localId}`,
                    role: "assistant",
                    sessionId,
                    content: "",
                    status: "loading",
                    executionSteps: [],
                    evidenceIds: [],
                    views: [],
                    approvals: [],
                },
            });

            // 优先 getContext；否则用 selectedObject 构造最小 object 快照。
            const capturedContext: RawHostContext =
                getContext === undefined
                    ? selectedObject === undefined
                        ? {}
                        : {
                              object: {
                                  type: selectedObject.type,
                                  rawId: selectedObject.id,
                                  name: selectedObject.name,
                              },
                          }
                    : await getContext();
            const snapshot = await transport.createContextSnapshot(capturedContext, mode);
            const run = await transport.createRun(sessionId, {
                message,
                contextSnapshotId: snapshot.id,
                clientRequestId: localId,
                ...(attachments.length
                    ? { attachmentIds: attachments.map((file) => file.id) }
                    : {}),
            });
            const runId = run.runId ?? run.id;
            if (runId === undefined) throw new Error("Missing run ID");
            onRunAccepted?.(sessionId);
            dispatch({ type: "run-bound", runId, userMessageId: `user:${localId}` });

            // 首条消息可能触发服务端改标题；刷新列表失败不应把已接受的 Run 标为发送失败。
            void refreshSessions().catch(() => undefined);

            // SSE 结束后 getRun 兜底终态（断流或未收到 RUN_FINISHED 时）。
            void (async () => {
                try {
                    for await (const event of transport.watchRun(runId)) {
                        if (activeSessionRef.current === sessionId)
                            dispatch({ type: "event", event });
                    }
                    const final = await transport.getRun(runId);
                    if (activeSessionRef.current !== sessionId) return;
                    if (final.status === "failed")
                        dispatch({ type: "failed", message: "Agent 执行失败，请重试。" });
                    if (final.status === "cancelled") dispatch({ type: "cancelled" });
                } catch {
                    if (activeSessionRef.current === sessionId)
                        dispatch({ type: "failed", message: "连接中断，请刷新会话查看执行状态。" });
                }
            })();
            return true;
        } catch (error) {
            dispatch({
                type: "failed",
                message:
                    error instanceof AssistantApiError
                        ? error.message
                        : "连接中断，已保留当前结果；请稍后重试。",
            });
            return false;
        }
    };

    /** 向服务端请求取消当前 activeRunId。 */
    const cancel = () => {
        if (state.activeRunId !== undefined) void transport.cancelRun(state.activeRunId);
    };

    /**
     * 处理审批或 A2UI 表单：resumeRun 成功后追加新助手占位并继续 watchRun。
     * 请求未接受前失败则回滚为 pending；已接受后失败走 failed 并提示刷新。
     */
    const resolveApproval = async (
        approval: ApprovalRequest,
        decision: "approved" | "rejected",
        form?: A2uiFormAction,
    ) => {
        const responseKey = `${approval.runId}:${approval.id}`;
        if (resolvingInterrupts.current.has(responseKey)) return;
        resolvingInterrupts.current.add(responseKey);

        // accepted 为 true 表示 resumeRun 已成功；此后失败走 failed 而非回滚 pending。
        let accepted = false;
        setError(undefined);
        dispatch({
            type: "approval-status",
            interruptId: approval.id,
            interruptRunId: approval.runId,
            status: "submitting",
        });
        try {
            const localId = crypto.randomUUID();
            const response: ResumeRunRequest =
                decision === "approved"
                    ? {
                          interruptId: approval.id,
                          status: "resolved" as const,
                          payload: form === undefined ? { approved: true as const } : { form },
                          clientRequestId: localId,
                      }
                    : {
                          interruptId: approval.id,
                          status: "cancelled" as const,
                          payload: { approved: false as const },
                          clientRequestId: localId,
                      };
            const run = await transport.resumeRun(approval.runId, response);
            const runId = run.runId ?? run.id;
            if (runId === undefined) throw new Error("Missing resumed run ID");
            accepted = true;
            dispatch({
                type: "resume-bound",
                interruptId: approval.id,
                interruptRunId: approval.runId,
                decision,
                runId,
                assistant: {
                    id: `assistant:${localId}`,
                    role: "assistant",
                    content: "",
                    status: "loading",
                    executionSteps: [],
                    evidenceIds: [],
                    views: [],
                    approvals: [],
                },
            });
            for await (const event of transport.watchRun(runId)) dispatch({ type: "event", event });
            const final = await transport.getRun(runId);
            if (final.status === "failed")
                dispatch({ type: "failed", message: "Agent 恢复执行失败，请重试。" });
            if (final.status === "cancelled") dispatch({ type: "cancelled" });
        } catch (error) {
            if (!accepted)
                dispatch({
                    type: "approval-status",
                    interruptId: approval.id,
                    interruptRunId: approval.runId,
                    status: "pending",
                });
            else dispatch({ type: "failed", message: "连接中断，请刷新会话查看最新执行状态。" });
            setError(
                error instanceof AssistantApiError && error.code === "SENSITIVE_INPUT_BLOCKED"
                    ? error.message
                    : "无法确认提交结果，请刷新会话查看最新状态后再重试。",
            );
        } finally {
            resolvingInterrupts.current.delete(responseKey);
        }
    };

    return { submit, cancel, resolveApproval };
}
