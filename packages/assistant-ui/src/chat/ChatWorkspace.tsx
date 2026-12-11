/**
 * 聊天工作区 Shell：会话侧栏、MessageList、ChatComposer 与 transport 编排。
 * 消息态由 chatReducer 驱动；Run/SSE、审批恢复与会话 CRUD 均经 ChatAgentPort。
 */

import { IconFont } from "../components/IconFont.js";
import { OperationFeedback } from "../components/OperationFeedback.js";
import type { ChatAgentPort, SessionDto } from "@assistant/assistant-transport";
import type {
    AttachmentPolicy,
    AgUiEvent,
    HostNavigationAction,
    ModelDto,
} from "@assistant/contracts";
import type { RawHostContext } from "@assistant/context";
import { PlusOutlined } from "@ant-design/icons";
import { Conversations } from "@ant-design/x";
import { Button, Drawer, Popover, Spin } from "antd";
import {
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useReducer,
    useRef,
    useState,
    type ReactNode,
    type UIEvent,
} from "react";

import { MemoryActions } from "./memory/MemoryPanels.js";
import { WorkspaceComposer } from "./composer/WorkspaceComposer.js";
import { WorkspaceHeader } from "./layout/WorkspaceHeader.js";
import { MessageList } from "./messages/MessageList.js";
import { toMessages } from "./state/workspace-history.js";
import { createChatRunActions } from "./execution/run-actions.js";
import { refreshSessionPage, loadMoreSessionPages } from "./sessions/session-pages.js";
import { chatReducer, initialChatState } from "./state/store.js";
import { createSessionActions } from "./sessions/session-actions.js";
import { createSessionMenu, SessionListFooter } from "./sessions/session-navigation.js";
import { SessionArchiveDrawer } from "./sessions/SessionArchiveDrawer.js";
import { SessionActionDialog, type SessionAction } from "./sessions/SessionActionDialog.js";
import { ASSISTANT_OVERLAY_Z_INDEX } from "../theme/theme.js";

/** 嵌入宿主时可选的业务对象锚点，用于 Context 快照与 Composer 展示名。 */
export interface SelectedBusinessObject {
    id: string;
    type: string;
    name: string;
}

/** 嵌入或独立 Web 下的完整聊天布局与 transport 生命周期绑定。 */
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
    showArchiveDrawer = false,
    renderTrajectory,
    initialSessionId,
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
    showArchiveDrawer?: boolean;
    initialSessionId?: string | undefined;
    /** 壳层提供只读轨迹内容；Shared Chat Core 不依赖管理应用或追踪 HTTP 实现。 */
    renderTrajectory?: (context: {
        sessionId: string | undefined;
        activeRunId: string | undefined;
        latestRunId: string | undefined;
    }) => ReactNode;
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

    // 本地软删会话 id，分页合并时过滤，避免已删项被下一页带回。
    const removedSessionIds = useRef(new Set<string>());
    const sessionTransportRef = useRef(transport);
    sessionTransportRef.current = transport;
    // 草稿保留附件与模型配置所需的 ID，首次发送成功后才进入历史。
    const [draftSessionId, setDraftSessionId] = useState<string>();
    const draftSessionRef = useRef<string>(undefined);
    const creatingDraft = useRef(false);
    const visibleSessions = sessions.filter((session) => session.id !== draftSessionId);
    const [activeSessionId, setActiveSessionId] = useState<string | undefined>(initialSessionId);
    const [memoryQuote, setMemoryQuote] = useState<{ value: string }>();
    const [memoryTarget, setMemoryTarget] = useState<{ sessionId: string; messageId: string }>();
    const [archivedSessions, setArchivedSessions] = useState<SessionDto[]>([]);
    const [archiveOpen, setArchiveOpen] = useState(false);
    const [archiveLoading, setArchiveLoading] = useState(false);
    const [archiveError, setArchiveError] = useState(false);
    const [restoreError, setRestoreError] = useState(false);
    const [archiveBusy, setArchiveBusy] = useState(false);
    const [sessionListOpen, setSessionListOpen] = useState(false);
    const [loading, setLoading] = useState(true);
    const [historyPage, setHistoryPage] = useState<{
        sessionId: string;
        cursor: string | undefined;
        loading: boolean;
        error: boolean;
    }>();
    const historyRequest = useRef({ generation: 0, loading: false });
    const [error, setError] = useState<string>();
    const [models, setModels] = useState<ModelDto[]>([]);
    const [modelBusy, setModelBusy] = useState(false);
    const [modelsLoaded, setModelsLoaded] = useState(false);
    const [attachmentPolicy, setAttachmentPolicy] = useState<AttachmentPolicy>();

    // watchRun 闭包用 ref 比对，避免用户切换会话后旧 Run 的 SSE 写入当前 UI。
    const activeSessionRef = useRef(activeSessionId);
    activeSessionRef.current = activeSessionId;

    useEffect(() => {
        let disposed = false;
        setAttachmentPolicy(undefined);

        // transport 切换时重新拉附件策略；失败则 Composer 不展示上传能力。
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
    const [conversationView, setConversationView] = useState<"conversation" | "trajectory">(
        "conversation",
    );
    const viewId = useId();
    useEffect(() => setConversationView("conversation"), [activeSessionId]);
    const latestRunId = state.messages.findLast((message) => message.runId !== undefined)?.runId;

    // 同一 interrupt 防重复 resume（双击审批/表单提交）。
    const resolvingInterrupts = useRef(new Set<string>());

    // 有 activeRun 或任一条助手/用户 loading 气泡时视为会话执行中。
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
        (reset = false) =>
            refreshSessionPage(
                {
                    transport,
                    sessionTransportRef,
                    sessionPageRequest,
                    removedSessionIds,
                    setSessionPage,
                    setSessions,
                },
                reset,
            ),
        [transport],
    );

    const loadMoreSessions = useCallback(
        () =>
            loadMoreSessionPages({
                transport,
                sessionTransportRef,
                sessionPageRequest,
                removedSessionIds,
                setSessionPage,
                setSessions,
            }),
        [transport],
    );

    /** 接近列表底部时触发加载更多会话。 */
    const onSessionScroll = (event: UIEvent<HTMLDivElement>) => {
        const element = event.target;
        if (
            element instanceof HTMLElement &&
            element.scrollHeight - element.scrollTop - element.clientHeight < 64 &&
            !sessionPage.error
        )
            void loadMoreSessions();
    };

    /** 准备新聊天草稿，清空当前消息和输入区。 */
    const createSession = useCallback(async () => {
        if (creatingDraft.current) return undefined;
        creatingDraft.current = true;
        setError(undefined);
        try {
            const session = await transport.createSession({ title: "新会话", mode });
            if (sessionTransportRef.current !== transport) return undefined;
            const previousDraft = draftSessionRef.current;
            draftSessionRef.current = session.id;
            setDraftSessionId(session.id);
            setSessions((current) => [
                session,
                ...current.filter((item) => item.id !== previousDraft),
            ]);
            activeSessionRef.current = session.id;
            setActiveSessionId(session.id);
            setLoading(false);
            dispatch({ type: "reset", messages: [] });
            return session.id;
        } catch {
            setError("无法创建新会话，请检查登录状态或刷新助手。");
            return undefined;
        } finally {
            creatingDraft.current = false;
        }
    }, [mode, transport]);

    // 挂载：拉会话列表，无 active 则 createSession；卸载时递增 generation 作废分页。
    useEffect(() => {
        let disposed = false;
        void refreshSessions(true)
            .then(async (items) => {
                if (disposed || initialSessionId || activeSessionRef.current) return;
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
    }, [createSession, refreshSessions, initialSessionId]);

    // 仅展开归档时查询历史，最近会话继续使用原有分页。
    useEffect(() => {
        if (!archiveOpen) return;

        let disposed = false;
        setArchiveLoading(true);
        setArchiveError(false);
        setRestoreError(false);
        void transport
            .listSessions()
            .then(({ items }) => {
                if (!disposed)
                    setArchivedSessions(items.filter((item) => item.status === "archived"));
            })
            .catch(() => !disposed && setArchiveError(true))
            .finally(() => !disposed && setArchiveLoading(false));
        return () => {
            disposed = true;
        };
    }, [archiveOpen, transport]);

    // 最新一页恢复待处理审批；切换会话时使所有旧页响应失效。
    useEffect(() => {
        if (activeSessionId === undefined || activeSessionId === draftSessionRef.current) return;

        let disposed = false;
        const request = historyRequest.current;
        request.generation++;
        request.loading = false;
        setHistoryPage(undefined);
        setLoading(true);
        void transport
            .listMessages(activeSessionId, { limit: 20 })
            .then((result) => {
                if (disposed) return;
                dispatch({ type: "reset", messages: toMessages(result) });
                setHistoryPage({
                    sessionId: activeSessionId,
                    cursor: result.nextCursor,
                    loading: false,
                    error: false,
                });
            })
            .catch(() => !disposed && setError("无法读取此会话。"))
            .finally(() => !disposed && setLoading(false));
        return () => {
            disposed = true;
            request.generation++;
        };
    }, [activeSessionId, transport]);

    /** 旧页只追加历史，保留正在运行的 SSE 及审批状态。 */
    const loadOlderHistory = async () => {
        const page = historyPage;
        const request = historyRequest.current;
        if (!page?.cursor || page.sessionId !== activeSessionRef.current || request.loading) return;
        const generation = request.generation;
        request.loading = true;
        setHistoryPage({ ...page, loading: true, error: false });
        try {
            const result = await transport.listMessages(page.sessionId, {
                limit: 20,
                before: page.cursor,
            });
            if (request.generation !== generation || activeSessionRef.current !== page.sessionId)
                return;
            dispatch({ type: "prepend-history", messages: toMessages(result) });
            setHistoryPage({ ...page, cursor: result.nextCursor, loading: false, error: false });
        } catch {
            if (request.generation === generation && activeSessionRef.current === page.sessionId)
                setHistoryPage({ ...page, loading: false, error: true });
        } finally {
            if (request.generation === generation) request.loading = false;
        }
    };

    useEffect(() => {
        if (!memoryTarget || memoryTarget.sessionId !== activeSessionId || loading) return;
        const frame = requestAnimationFrame(() => {
            const element = document.querySelector(
                `[data-conversation-message-id="${CSS.escape(memoryTarget.messageId)}"]`,
            );
            if (element) {
                element.scrollIntoView({ block: "center" });
                setMemoryTarget(undefined);
            } else if (
                historyPage?.cursor &&
                historyPage.sessionId === activeSessionId &&
                !historyPage.loading &&
                !historyPage.error
            ) {
                void loadOlderHistory();
            }
        });
        return () => cancelAnimationFrame(frame);
    });

    const { submit, cancel, resolveApproval } = createChatRunActions({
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
        onRunAccepted: (sessionId) => {
            if (draftSessionRef.current !== sessionId) return;
            draftSessionRef.current = undefined;
            setDraftSessionId(undefined);
        },
        refreshSessions,
        dispatch,
        setError,
    });

    const useSessionHeader = workspaceClassName?.includes("codex-workspace") ?? false;
    const panelLayout = layout === "panel";

    const chatBodyRef = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const body = chatBodyRef.current;
        const composer = body?.querySelector<HTMLElement>(":scope > .assistant-composer-region");
        if (!body || !composer || !useSessionHeader) return;

        // 输入区在滚动容器外，消息底部按实际高度为附件和多行输入留白。
        const reserveComposerSpace = () => {
            body.style.setProperty("--assistant-composer-height", `${composer.offsetHeight}px`);
        };
        reserveComposerSpace();
        const observer = new ResizeObserver(reserveComposerSpace);
        observer.observe(composer, { box: "border-box" });
        return () => {
            observer.disconnect();
            body.style.removeProperty("--assistant-composer-height");
        };
    }, [useSessionHeader]);

    // 空会话欢迎区示例 prompt；有 selectedObject 时带入对象名。
    const prompts = [
        selectedObject === undefined
            ? "看看当前对象最近的质量趋势"
            : `看看${selectedObject.name}最近的质量趋势`,
        "有哪些异常需要优先处理？",
        "根据已授权数据说明当前质量情况",
    ];
    const activeSessionTitle =
        sessions.find((session) => session.id === activeSessionId)?.title ?? "新会话";

    const { renameSession, deleteSession, changeSessionArchive } = createSessionActions({
        transport,
        sessions,
        activeSessionId,
        activeSessionRef,
        sessionTransportRef,
        removedSessionIds,
        sessionBusy,
        archiveBusy,
        archiveOpen,
        archiveLoading,
        setSessions,
        setArchivedSessions,
        setActiveSessionId,
        setArchiveBusy,
        setRestoreError,
        setLoading,
        setError,
        dispatch,
    });

    const sessionItems = visibleSessions.map((session) => ({
        key: session.id,
        label: session.title,
        disabled: sessionBusy || archiveBusy || sessionAction !== undefined,
    }));

    const sessionMenu = createSessionMenu({
        sessions,
        sessionBusy,
        archiveBusy,
        archiveOpen,
        archiveLoading,
        changeSessionArchive,
        setSessionListOpen,
        setSessionAction,
    });
    // 存在待处理/提交中 interrupt 时锁定 Composer，避免与 resume 并发。
    const hasPendingApproval = state.messages.some((message) =>
        message.approvals.some(
            (approval) => approval.status === "pending" || approval.status === "submitting",
        ),
    );

    const sessionListFooter = (
        <SessionListFooter
            sessions={visibleSessions}
            sessionPage={sessionPage}
            loadMoreSessions={loadMoreSessions}
        />
    );

    const sessionListContent = (
        <div
            className={`assistant-session-menu${panelLayout ? " assistant-session-drawer-list" : ""}`}
            onScrollCapture={onSessionScroll}
        >
            {visibleSessions.length === 0 ? (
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
            icon={<IconFont name="history" />}
            aria-label="会话列表"
            title="会话列表"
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
    const activeSessionMenu =
        activeSessionId && activeSessionId !== draftSessionId
            ? sessionMenu({ key: activeSessionId })
            : undefined;

    // 会话头部直接复用页签，避免重复标题和两行导航。
    const conversationTabs = renderTrajectory ? (
        <div className="assistant-conversation-tabs" role="tablist" aria-label="会话视图">
            {(["conversation", "trajectory"] as const).map((view) => (
                <button
                    key={view}
                    type="button"
                    role="tab"
                    id={viewId + "-" + view}
                    aria-selected={conversationView === view}
                    aria-controls={viewId + "-panel-" + view}
                    tabIndex={conversationView === view ? 0 : -1}
                    onClick={() => setConversationView(view)}
                    onKeyDown={(event) => {
                        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                        event.preventDefault();
                        const next = view === "conversation" ? "trajectory" : "conversation";
                        setConversationView(next);
                        document.getElementById(viewId + "-" + next)?.focus();
                    }}
                >
                    {view === "conversation" ? "对话" : "轨迹"}
                </button>
            ))}
        </div>
    ) : null;

    const workspace = (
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
                <aside className="assistant-conversations" aria-label="会话列表" title="会话列表">
                    {sidebarHeader !== undefined && (
                        <>
                            <div className="assistant-sidebar-brand">{sidebarHeader}</div>
                            <Button
                                className="assistant-new-chat"
                                type={mode === "standalone" ? "primary" : "text"}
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
                            type={mode === "standalone" ? "primary" : "text"}
                            icon={<PlusOutlined />}
                            aria-label="新建会话"
                            title="新建会话"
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
                <WorkspaceHeader
                    panelLayout={panelLayout}
                    useSessionHeader={useSessionHeader}
                    resolvedHeading={resolvedHeading}
                    hasTrajectory={Boolean(renderTrajectory)}
                    conversationTabs={conversationTabs}
                    activeSessionTitle={activeSessionTitle}
                    showArchiveDrawer={showArchiveDrawer}
                    archiveBusy={archiveBusy}
                    sidebarHeader={sidebarHeader}
                    sessionListButton={sessionListButton}
                    activeSessionMenu={activeSessionMenu}
                    sessionBusy={sessionBusy}
                    sessionAction={sessionAction}
                    createSession={createSession}
                    setArchiveLoading={setArchiveLoading}
                    setArchiveOpen={setArchiveOpen}
                />
                {!useSessionHeader && conversationTabs}
                {error && <OperationFeedback content={error} />}
                <div className="assistant-live-region" aria-live="polite">
                    {state.activeRunId ? "助手正在执行" : "助手已就绪"}
                </div>
                <div
                    ref={chatBodyRef}
                    className={
                        useSessionHeader
                            ? "assistant-chat-body--full-scroll"
                            : "assistant-chat-body"
                    }
                >
                    <div
                        className={
                            useSessionHeader ? "assistant-chat-scroll" : "assistant-chat-body"
                        }
                    >
                        <div
                            className={
                                useSessionHeader
                                    ? "assistant-chat-messages"
                                    : "assistant-chat-scroll"
                            }
                            hidden={conversationView === "trajectory"}
                            {...(renderTrajectory
                                ? {
                                      role: "tabpanel",
                                      id: viewId + "-panel-conversation",
                                      "aria-labelledby": viewId + "-conversation",
                                  }
                                : {})}
                        >
                            {loading ? (
                                <div className="assistant-chat-history-loading">
                                    <Spin />
                                </div>
                            ) : (
                                <MessageList
                                    key={activeSessionId}
                                    messages={state.messages}
                                    transport={transport}
                                    {...(historyPage?.cursor &&
                                    historyPage.sessionId === activeSessionId
                                        ? {
                                              olderHistory: {
                                                  loading: historyPage.loading,
                                                  error: historyPage.error,
                                                  load: loadOlderHistory,
                                              },
                                          }
                                        : {})}
                                    compactEvidenceOverlay={mode === "assistant"}
                                    {...(selectedObject?.name
                                        ? { objectName: selectedObject.name }
                                        : {})}
                                    {...(panelLayout || useSessionHeader
                                        ? {
                                              prompts,
                                              onPrompt: (value) => void submit(value),
                                              welcomeVariant: panelLayout ? "panel" : "independent",
                                              welcomeTitle:
                                                  "携手 Copilot AI，从深度洞察走向高效行动。",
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
                        {renderTrajectory && conversationView === "trajectory" && (
                            <div
                                className="assistant-trajectory-region"
                                role="tabpanel"
                                id={viewId + "-panel-trajectory"}
                                aria-labelledby={viewId + "-trajectory"}
                            >
                                {renderTrajectory({
                                    sessionId: activeSessionId,
                                    activeRunId: state.activeRunId,
                                    latestRunId,
                                })}
                            </div>
                        )}
                    </div>
                    {/* 轨迹模式保留输入区挂载；会话切换仍由内部 Composer key 重置草稿。 */}
                    <WorkspaceComposer
                        memoryQuote={memoryQuote}
                        compact={panelLayout}
                        transport={transport}
                        activeSessionId={activeSessionId}
                        activeRunId={state.activeRunId}
                        conversationView={conversationView}
                        hasPendingApproval={hasPendingApproval}
                        archiveBusy={archiveBusy}
                        modelBusy={modelBusy}
                        modelsLoaded={modelsLoaded}
                        models={models}
                        sessions={sessions}
                        sessionAction={sessionAction}
                        loading={loading}
                        sessionBusy={sessionBusy}
                        attachmentPolicy={attachmentPolicy}
                        composerObjectName={composerObjectName}
                        setModels={setModels}
                        setSessions={setSessions}
                        setModelBusy={setModelBusy}
                        setError={setError}
                        submit={submit}
                        cancel={cancel}
                    />
                </div>
            </section>
            {showArchiveDrawer && (
                <SessionArchiveDrawer
                    archivedSessions={archivedSessions}
                    archiveLoading={archiveLoading}
                    archiveError={archiveError}
                    restoreError={restoreError}
                    sessionBusy={sessionBusy}
                    archiveBusy={archiveBusy}
                    changeSessionArchive={changeSessionArchive}
                    archiveOpen={archiveOpen}
                    setArchiveOpen={setArchiveOpen}
                />
            )}
            {panelLayout && (
                // panel 布局：侧栏会话收进 Drawer，浮层 z-index 与主题 ASSISTANT_OVERLAY_Z_INDEX 对齐。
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
    return (
        <MemoryActions.Provider
            value={
                transport.memory
                    ? {
                          client: transport.memory,
                          open: (sessionId, messageId) => {
                              setActiveSessionId(sessionId);
                              setConversationView("conversation");
                              setMemoryTarget(messageId ? { sessionId, messageId } : undefined);
                          },
                          quote: (content) =>
                              setMemoryQuote({ value: `【引用旧提问】\n${content}` }),
                      }
                    : undefined
            }
        >
            {workspace}
        </MemoryActions.Provider>
    );
}
