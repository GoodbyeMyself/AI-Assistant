/** ChatWorkspace模块，负责 src/chat 下的实现。 */

import type { ChatAgentPort, MessageListDto, SessionDto } from "@assistant/assistant-transport";
import { AssistantApiError } from "@assistant/assistant-transport";
import type {
    AttachmentPolicy,
    AttachmentSummary,
    AgUiEvent,
    HostNavigationAction,
    ModelDto,
    A2uiFormAction,
    ResumeRunRequest,
} from "@assistant/contracts";
import type { RawHostContext } from "@assistant/context";
import {
    FolderOutlined,
    DeleteOutlined,
    EditOutlined,
    MoreOutlined,
    PlusOutlined,
    UnorderedListOutlined,
} from "@ant-design/icons";
import { Conversations } from "@ant-design/x";
import { Alert, Button, Divider, Drawer, Dropdown, Popover, Spin } from "antd";
import {
    useCallback,
    useEffect,
    useReducer,
    useRef,
    useState,
    type ReactNode,
    type UIEvent,
} from "react";

import { ChatComposer } from "./composer/ChatComposer.js";
import { ChatModelSelect } from "./composer/ChatModelSelect.js";
import { MessageList } from "./messages/MessageList.js";
import { restoreHistoryMessages } from "./state/history.js";
import { chatReducer, initialChatState } from "./state/store.js";
import type { ApprovalRequest, ChatMessage } from "./state/types.js";
import { mergeSessionItems } from "./sessions/session-items.js";
import { SessionActionDialog, type SessionAction } from "./sessions/SessionActionDialog.js";
import { AssistantBrandIcon } from "../AssistantBrandIcon.js";
import { ASSISTANT_OVERLAY_Z_INDEX } from "../theme/theme.js";

export interface SelectedBusinessObject {
    id: string;
    type: string;
    name: string;
}

/** 转换为消息。 */
function toMessages(result: MessageListDto): ChatMessage[] {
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

/** 渲染ChatWorkspace组件。 */
export function ChatWorkspace({
    transport,
    selectedObject,
    getContext,
    mode = "standalone",
    headingTitle,
    workspaceClassName,
    sidebarFooter,
    sidebarHeader,
    layout = "default",
    onHostAction,
}: {
    transport: ChatAgentPort<AgUiEvent>;
    selectedObject?: SelectedBusinessObject;
    getContext?: () => RawHostContext | Promise<RawHostContext>;
    mode?: "assistant" | "standalone";
    headingTitle?: string;
    workspaceClassName?: string;
    sidebarFooter?: ReactNode;
    sidebarHeader?: ReactNode;
    layout?: "default" | "panel";
    onHostAction?: (action: HostNavigationAction) => void;
}) {
    const resolvedHeading =
        headingTitle ?? (mode === "standalone" ? "数据证据工作台" : "业务智能助手");
    const [sessions, setSessions] = useState<SessionDto[]>([]);
    const [sessionPage, setSessionPage] = useState<{
        hasMore: boolean;
        loading: boolean;
        error?: string;
    }>({ hasMore: false, loading: false });
    const sessionPageRequest = useRef<{
        generation: number;
        loading: boolean;
        cursor: string | undefined;
        hasMore: boolean;
    }>({ generation: 0, loading: false, cursor: undefined, hasMore: false });
    const removedSessionIds = useRef(new Set<string>());
    const sessionTransportRef = useRef(transport);
    sessionTransportRef.current = transport;
    const [activeSessionId, setActiveSessionId] = useState<string>();
    const [sessionListOpen, setSessionListOpen] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string>();
    const [models, setModels] = useState<ModelDto[]>([]);
    const [modelBusy, setModelBusy] = useState(false);
    const [modelsLoaded, setModelsLoaded] = useState(false);
    const [attachmentPolicy, setAttachmentPolicy] = useState<AttachmentPolicy>();
    const activeSessionRef = useRef(activeSessionId);
    activeSessionRef.current = activeSessionId;
    useEffect(() => {
        let disposed = false;
        setAttachmentPolicy(undefined);
        void transport
            .attachmentPolicy?.()
            .then((policy) => {
                if (!disposed) setAttachmentPolicy(policy);
            })
            .catch(() => undefined);
        return () => {
            disposed = true;
        };
    }, [transport]);
    const [sessionAction, setSessionAction] = useState<SessionAction>();
    const [state, dispatch] = useReducer(chatReducer, initialChatState);
    const resolvingInterrupts = useRef(new Set<string>());
    const sessionBusy =
        state.activeRunId !== undefined ||
        state.messages.some((message) => message.status === "loading");
    const composerObjectName =
        selectedObject?.name ?? (getContext !== undefined ? "当前页面" : "业务对象");

    useEffect(() => {
        if (!transport.listModels) return;
        let disposed = false;
        void transport
            .listModels()
            .then((result) => {
                if (!disposed) {
                    setModels(result.items);
                    setModelsLoaded(true);
                }
            })
            .catch(() => {
                if (!disposed) setError("无法加载可用模型，请刷新后重试。");
            });
        return () => {
            disposed = true;
        };
    }, [transport]);

    const refreshSessions = useCallback(
        async (reset = false) => {
            if (sessionTransportRef.current !== transport) return [];
            const request = sessionPageRequest.current;
            const generation = reset ? ++request.generation : request.generation;
            if (reset) {
                request.loading = false;
                request.cursor = undefined;
                request.hasMore = false;
                setSessionPage({ hasMore: false, loading: false });
                setSessions([]);
            }
            const result = await transport.listSessionPage({ limit: 20 });
            if (generation !== request.generation) return [];
            const items = result.items.filter(
                (item) => item.status === "active" && !removedSessionIds.current.has(item.id),
            );
            setSessions((current) =>
                mergeSessionItems(reset ? [] : current, items, true, removedSessionIds.current),
            );
            if (reset) {
                request.cursor = result.nextCursor;
                request.hasMore = result.hasMore;
                setSessionPage({ hasMore: result.hasMore, loading: false });
            }
            return items;
        },
        [transport],
    );

    const loadMoreSessions = useCallback(async () => {
        if (sessionTransportRef.current !== transport) return;
        const request = sessionPageRequest.current;
        const before = request.cursor;
        if (request.loading || !request.hasMore || !before) return;
        const generation = request.generation;
        request.loading = true;
        setSessionPage({ hasMore: request.hasMore, loading: true });
        try {
            const result = await transport.listSessionPage({ limit: 10, before });
            if (generation !== request.generation) return;
            if (result.hasMore && (!result.nextCursor || result.nextCursor === before))
                throw new Error("Session cursor did not advance.");
            setSessions((current) =>
                mergeSessionItems(current, result.items, false, removedSessionIds.current),
            );
            request.cursor = result.nextCursor;
            request.hasMore = result.hasMore;
            setSessionPage({ hasMore: result.hasMore, loading: false });
        } catch {
            if (generation === request.generation)
                setSessionPage({
                    hasMore: request.hasMore,
                    loading: false,
                    error: "会话加载失败，点击重试",
                });
        } finally {
            if (generation === request.generation) request.loading = false;
        }
    }, [transport]);

    /** 响应会话Scroll。 */
    const onSessionScroll = (event: UIEvent<HTMLDivElement>) => {
        const element = event.target;
        if (
            element instanceof HTMLElement &&
            element.scrollHeight - element.scrollTop - element.clientHeight < 64 &&
            !sessionPage.error
        )
            void loadMoreSessions();
    };

    const createSession = useCallback(async () => {
        setError(undefined);
        try {
            const session = await transport.createSession({ title: "新会话", mode });
            setSessions((current) => [session, ...current]);
            setActiveSessionId(session.id);
            dispatch({ type: "reset", messages: [] });
            return session.id;
        } catch {
            setError("无法创建新会话，请检查登录状态或刷新助手。");
            return undefined;
        }
    }, [mode, transport]);

    useEffect(() => {
        let disposed = false;
        void refreshSessions(true)
            .then(async (items) => {
                if (disposed) return;
                const active = items.find((item) => item.status === "active");
                const id = active?.id ?? (await createSession());
                if (!disposed && id !== undefined) setActiveSessionId(id);
            })
            .catch(() => !disposed && setError("无法加载会话，请检查 Agent Server。"))
            .finally(() => !disposed && setLoading(false));
        return () => {
            disposed = true;
            sessionPageRequest.current.generation += 1;
        };
    }, [createSession, refreshSessions]);

    useEffect(() => {
        if (activeSessionId === undefined) return;
        let disposed = false;
        setLoading(true);
        void transport
            .listMessages(activeSessionId)
            .then(
                (result) => !disposed && dispatch({ type: "reset", messages: toMessages(result) }),
            )
            .catch(() => !disposed && setError("无法读取此会话。"))
            .finally(() => !disposed && setLoading(false));
        return () => {
            disposed = true;
        };
    }, [activeSessionId, transport]);

    /** 提供submit。 */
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
            dispatch({ type: "run-bound", runId });
            // The server derives the title when accepting the first message.
            // Refreshing the list must not turn an accepted Run into a failed send.
            void refreshSessions().catch(() => undefined);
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

    /** 取消当前状态。 */
    const cancel = () => {
        if (state.activeRunId !== undefined) void transport.cancelRun(state.activeRunId);
    };

    /** 解析批准。 */
    const resolveApproval = async (
        approval: ApprovalRequest,
        decision: "approved" | "rejected",
        form?: A2uiFormAction,
    ) => {
        const responseKey = `${approval.runId}:${approval.id}`;
        if (resolvingInterrupts.current.has(responseKey)) return;
        resolvingInterrupts.current.add(responseKey);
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

    const useSessionHeader = workspaceClassName?.includes("codex-workspace") ?? false;
    const panelLayout = layout === "panel";
    const prompts = [
        selectedObject === undefined
            ? "看看当前对象最近的质量趋势"
            : `看看${selectedObject.name}最近的质量趋势`,
        "有哪些异常需要优先处理？",
        "根据已授权数据说明当前质量情况",
    ];
    const activeSessionTitle =
        sessions.find((session) => session.id === activeSessionId)?.title ?? "新会话";

    /** 提供rename会话。 */
    const renameSession = async (sessionId: string, title: string) => {
        const updated = await transport.updateSession(sessionId, { title });
        setSessions((current) =>
            current.map((session) => (session.id === sessionId ? updated : session)),
        );
    };

    /** 删除会话。 */
    const deleteSession = async (sessionId: string) => {
        if (sessionBusy) throw new Error("Session execution is active.");
        await transport.deleteSession(sessionId);
        removedSessionIds.current.add(sessionId);
        const remaining = sessions.filter((session) => session.id !== sessionId);
        setSessions(remaining);
        if (sessionId === activeSessionId) {
            dispatch({ type: "reset", messages: [] });
            setActiveSessionId(remaining[0]?.id);
        }
    };
    const sessionItems = sessions.map((session) => ({
        key: session.id,
        label: session.title,
        disabled: sessionBusy || sessionAction !== undefined,
    }));

    /** 提供会话Menu。 */
    const sessionMenu = (conversation: { key: string }) => ({
        trigger: (
            <Button
                type="text"
                size="small"
                icon={<MoreOutlined />}
                aria-label={`会话操作：${sessions.find((session) => session.id === conversation.key)?.title ?? "会话"}`}
            />
        ),
        items: [
            { key: "rename", label: "重命名", icon: <EditOutlined /> },
            { key: "delete", label: "删除", icon: <DeleteOutlined />, danger: true },
        ],
        onClick: ({ key }: { key: string }) => {
            const session = sessions.find((item) => item.id === conversation.key);
            if (session === undefined || (key !== "rename" && key !== "delete")) return;
            setSessionListOpen(false);
            setSessionAction({ type: key, session });
        },
    });
    const hasPendingApproval = state.messages.some((message) =>
        message.approvals.some(
            (approval) => approval.status === "pending" || approval.status === "submitting",
        ),
    );

    const sessionListFooter =
        sessions.length > 0 ? (
            <div className="assistant-session-page-footer" aria-live="polite">
                {sessionPage.loading ? (
                    <span role="status">
                        <Spin size="small" /> 正在加载会话…
                    </span>
                ) : sessionPage.error || sessionPage.hasMore ? (
                    <Button size="small" type="text" onClick={() => void loadMoreSessions()}>
                        {sessionPage.error ?? "加载更多会话"}
                    </Button>
                ) : (
                    <span>已显示全部会话</span>
                )}
            </div>
        ) : null;

    const sessionListContent = (
        <div
            className={`assistant-session-menu${panelLayout ? " assistant-session-drawer-list" : ""}`}
            onScrollCapture={onSessionScroll}
        >
            {sessions.length === 0 ? (
                <p className="assistant-session-menu-empty">还没有会话</p>
            ) : (
                <Conversations
                    {...(activeSessionId === undefined ? {} : { activeKey: activeSessionId })}
                    items={sessionItems}
                    menu={sessionMenu}
                    onActiveChange={(key) => {
                        setActiveSessionId(key);
                        setSessionListOpen(false);
                    }}
                />
            )}
            {sessionListFooter}
        </div>
    );
    const sessionListTrigger = (
        <Button
            type="text"
            className="assistant-header-icon"
            icon={<UnorderedListOutlined />}
            aria-label="会话列表"
            aria-expanded={sessionListOpen}
            {...(panelLayout
                ? { "aria-haspopup": "dialog" as const, onClick: () => setSessionListOpen(true) }
                : {})}
        />
    );
    const sessionListButton = panelLayout ? (
        sessionListTrigger
    ) : (
        <Popover
            trigger="click"
            placement="bottomRight"
            open={sessionListOpen}
            onOpenChange={setSessionListOpen}
            classNames={{ root: "assistant-session-popover" }}
            content={sessionListContent}
        >
            {sessionListTrigger}
        </Popover>
    );
    const activeSessionMenu = activeSessionId ? sessionMenu({ key: activeSessionId }) : undefined;

    return (
        <div
            className={[
                "assistant-workspace",
                panelLayout ? "assistant-workspace--panel" : "",
                workspaceClassName ?? "",
            ]
                .filter((name) => name.length > 0)
                .join(" ")}
        >
            {panelLayout ? null : (
                <aside className="assistant-conversations" aria-label="会话列表">
                    {sidebarHeader !== undefined && (
                        <>
                            <div className="assistant-sidebar-brand">{sidebarHeader}</div>
                            <Button
                                className="assistant-new-chat"
                                type="text"
                                icon={<PlusOutlined />}
                                disabled={sessionBusy || sessionAction !== undefined}
                                onClick={() => void createSession()}
                            >
                                新聊天
                            </Button>
                        </>
                    )}
                    <div className="assistant-sidebar-heading">
                        <span>{sidebarHeader === undefined ? "分析会话" : "最近会话"}</span>
                        <Button
                            type="text"
                            icon={<PlusOutlined />}
                            aria-label="新建会话"
                            disabled={sessionBusy || sessionAction !== undefined}
                            onClick={() => void createSession()}
                        />
                    </div>
                    <div className="assistant-conversations-body" onScrollCapture={onSessionScroll}>
                        <Conversations
                            {...(activeSessionId === undefined
                                ? {}
                                : { activeKey: activeSessionId })}
                            items={sessionItems}
                            menu={sessionMenu}
                            onActiveChange={setActiveSessionId}
                        />
                        {sessionListFooter}
                    </div>
                    {sidebarFooter !== undefined ? (
                        <div className="assistant-sidebar-footer">{sidebarFooter}</div>
                    ) : null}
                </aside>
            )}
            <section className="assistant-chat" aria-label="智能助手对话">
                <header
                    className={
                        panelLayout
                            ? "assistant-chat-header assistant-chat-header--panel"
                            : useSessionHeader
                              ? "assistant-chat-header assistant-chat-header--session"
                              : "assistant-chat-header"
                    }
                >
                    {useSessionHeader ? (
                        <>
                            <h1 className="assistant-sr-only">{resolvedHeading}</h1>
                            <div className="assistant-session-title">
                                <FolderOutlined aria-hidden />
                                <span
                                    className="assistant-session-title-text"
                                    title={activeSessionTitle}
                                >
                                    {activeSessionTitle}
                                </span>
                            </div>
                            <div className="assistant-session-actions">
                                {sidebarHeader !== undefined && (
                                    <span className="assistant-mobile-session-list">
                                        {sessionListButton}
                                    </span>
                                )}
                                <Dropdown
                                    trigger={["click"]}
                                    placement="bottomRight"
                                    disabled={
                                        !activeSessionMenu ||
                                        sessionBusy ||
                                        sessionAction !== undefined
                                    }
                                    menu={{
                                        items: activeSessionMenu?.items ?? [],
                                        onClick: ({ key }) => activeSessionMenu?.onClick({ key }),
                                    }}
                                >
                                    <Button
                                        type="text"
                                        icon={<MoreOutlined />}
                                        aria-label="更多操作"
                                        disabled={
                                            !activeSessionMenu ||
                                            sessionBusy ||
                                            sessionAction !== undefined
                                        }
                                    />
                                </Dropdown>
                                <Divider orientation="vertical" />
                                <Button
                                    type="text"
                                    icon={<PlusOutlined />}
                                    aria-label="新建会话"
                                    disabled={sessionBusy || sessionAction !== undefined}
                                    onClick={() => void createSession()}
                                />
                            </div>
                        </>
                    ) : panelLayout ? (
                        <>
                            <div className="assistant-panel-brand">
                                <span className="assistant-heading-mark" aria-hidden="true">
                                    <AssistantBrandIcon />
                                </span>
                                <h1 className="assistant-panel-brand-name" title={resolvedHeading}>
                                    {resolvedHeading}
                                </h1>
                            </div>
                            <div className="assistant-header-actions">
                                <Button
                                    type="text"
                                    className="assistant-header-icon"
                                    icon={<PlusOutlined />}
                                    aria-label="新建会话"
                                    disabled={sessionBusy || sessionAction !== undefined}
                                    onClick={() => void createSession()}
                                />
                                {sessionListButton}
                            </div>
                        </>
                    ) : (
                        <div className="assistant-heading">
                            <span className="assistant-heading-mark" aria-hidden="true">
                                AI
                            </span>
                            <div>
                                <span className="assistant-eyebrow">TRUSTED BUSINESS AI</span>
                                <h1>{resolvedHeading}</h1>
                                <small>基于当前页面上下文提供可信回答</small>
                            </div>
                        </div>
                    )}
                </header>
                {error && (
                    <Alert
                        closable
                        onClose={() => setError(undefined)}
                        type="error"
                        showIcon
                        title={error}
                    />
                )}
                <div className="assistant-live-region" aria-live="polite">
                    {state.activeRunId ? "助手正在执行" : "助手已就绪"}
                </div>
                <div className="assistant-chat-scroll">
                    {loading ? (
                        <Spin />
                    ) : (
                        <MessageList
                            messages={state.messages}
                            transport={transport}
                            compactEvidenceOverlay={mode === "assistant"}
                            {...(selectedObject?.name ? { objectName: selectedObject.name } : {})}
                            {...(panelLayout || useSessionHeader
                                ? {
                                      prompts,
                                      onPrompt: (value) => void submit(value),
                                      welcomeVariant: panelLayout ? "panel" : "independent",
                                      welcomeTitle: "携手 Copilot AI，从深度洞察走向高效行动。",
                                      ...(panelLayout
                                          ? {
                                                welcomeDescription:
                                                    "结合当前页面上下文，快速开始可信分析。",
                                            }
                                          : useSessionHeader
                                            ? {
                                                  welcomeDescription:
                                                      "基于当前页面与授权数据，协助你完成质量、趋势与异常分析。",
                                              }
                                            : {}),
                                  }
                                : {})}
                            onApproval={(approval, decision, form) =>
                                void resolveApproval(approval, decision, form)
                            }
                            {...(onHostAction === undefined ? {} : { onHostAction })}
                        />
                    )}
                </div>
                <div className="assistant-composer-region">
                    <div className="assistant-composer-shell">
                        <ChatComposer
                            key={activeSessionId ?? "new-session"}
                            loading={state.activeRunId !== undefined}
                            disabled={
                                hasPendingApproval ||
                                modelBusy ||
                                (transport.listModels !== undefined &&
                                    modelsLoaded &&
                                    models.length === 0) ||
                                sessionAction !== undefined
                            }
                            placeholder={
                                hasPendingApproval
                                    ? "请先完成当前表单或审批"
                                    : modelBusy
                                      ? "正在切换模型，请稍候…"
                                      : transport.listModels !== undefined &&
                                          modelsLoaded &&
                                          models.length === 0
                                        ? "请先配置并启用模型"
                                        : sessionAction !== undefined
                                          ? "请先完成当前会话操作"
                                          : "提问或输入 / 使用技能"
                            }
                            modelSlot={
                                transport.listModels ? (
                                    <ChatModelSelect
                                        models={models}
                                        modelsLoaded={modelsLoaded}
                                        modelBusy={modelBusy}
                                        modelId={
                                            sessions.find((s) => s.id === activeSessionId)
                                                ?.modelId ??
                                            models.find((m) => m.isDefault)?.id ??
                                            null
                                        }
                                        disabled={
                                            loading ||
                                            sessionBusy ||
                                            hasPendingApproval ||
                                            modelBusy ||
                                            !activeSessionId
                                        }
                                        hasPendingApproval={hasPendingApproval}
                                        onRefreshModels={() => {
                                            void transport.listModels!()
                                                .then((r) => setModels(r.items))
                                                .catch(() => setError("刷新模型列表失败。"));
                                        }}
                                        onChange={(modelId) => {
                                            if (!activeSessionId) return;
                                            setModelBusy(true);
                                            setError(undefined);
                                            void transport
                                                .updateSession(activeSessionId, { modelId })
                                                .then((updated) =>
                                                    setSessions((items) =>
                                                        items.map((s) =>
                                                            s.id === updated.id ? updated : s,
                                                        ),
                                                    ),
                                                )
                                                .catch(() =>
                                                    setError(
                                                        "模型切换失败；执行或二次确认期间不能切换，请刷新后重试。",
                                                    ),
                                                )
                                                .finally(() => setModelBusy(false));
                                        }}
                                    />
                                ) : null
                            }
                            objectName={composerObjectName}
                            {...(attachmentPolicy &&
                            activeSessionId &&
                            transport.uploadAttachment &&
                            transport.removeAttachment
                                ? {
                                      attachmentPolicy,
                                      onUploadAttachment: (file: File, signal: AbortSignal) =>
                                          transport.uploadAttachment!(
                                              activeSessionId,
                                              file,
                                              signal,
                                          ),
                                      onRemoveAttachment: (id: string) =>
                                          transport.removeAttachment!(activeSessionId, id),
                                  }
                                : {})}
                            onSubmit={(value, files) => submit(value, files)}
                            onCancel={cancel}
                        />
                    </div>
                </div>
            </section>
            {panelLayout && (
                <Drawer
                    title="会话列表"
                    placement="right"
                    size="min(360px, calc(100% - 16px))"
                    open={sessionListOpen}
                    onClose={() => setSessionListOpen(false)}
                    getContainer={false}
                    rootClassName="assistant-session-drawer"
                    rootStyle={{ position: "absolute" }}
                    zIndex={ASSISTANT_OVERLAY_Z_INDEX}
                    closable={{ placement: "end" }}
                    mask={{ closable: true }}
                    styles={{ body: { padding: 0, overflow: "hidden" } }}
                    destroyOnHidden
                >
                    {sessionListContent}
                </Drawer>
            )}
            {sessionAction !== undefined && (
                <SessionActionDialog
                    key={`${sessionAction.type}:${sessionAction.session.id}`}
                    action={sessionAction}
                    onRename={renameSession}
                    onDelete={deleteSession}
                    onClose={() => setSessionAction(undefined)}
                />
            )}
        </div>
    );
}
