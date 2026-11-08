/**
 * 聊天工作区 Shell：会话侧栏、MessageList、ChatComposer 与 transport 编排。
 * 消息态由 chatReducer 驱动；Run/SSE、审批恢复与会话 CRUD 均经 ChatAgentPort。
 */

import { ExpressionPreferencesSettings } from "./ExpressionPreferencesSettings.js";
import { OperationFeedback } from "../components/OperationFeedback.js";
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
    InboxOutlined,
    MoreOutlined,
    PlusOutlined,
    UnorderedListOutlined,
} from "@ant-design/icons";
import { Conversations } from "@ant-design/x";
import { Button, Divider, Drawer, Dropdown, Popover, Spin } from "antd";
import {
    useCallback,
    useEffect,
    useId,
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

/** 嵌入宿主时可选的业务对象锚点，用于 Context 快照与 Composer 展示名。 */
export interface SelectedBusinessObject {
    id: string;
    type: string;
    name: string;
}

/**
 * 将服务端消息列表 DTO 转为 Reducer 消息，
 * 并把尚未结束的 interrupt 挂到对应助手消息或补一条占位。
 */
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
    const [activeSessionId, setActiveSessionId] = useState<string>();
    const [archivedSessions, setArchivedSessions] = useState<SessionDto[]>([]);
    const [archiveOpen, setArchiveOpen] = useState(false);
    const [archiveLoading, setArchiveLoading] = useState(false);
    const [archiveError, setArchiveError] = useState(false);
    const [restoreError, setRestoreError] = useState(false);
    const [archiveBusy, setArchiveBusy] = useState(false);
    const [sessionListOpen, setSessionListOpen] = useState(false);
    const [loading, setLoading] = useState(true);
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
        async (reset = false) => {
            // transport 实例切换后丢弃进行中的分页请求，避免旧响应写回新连接。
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

    /** 会话列表触底分页；游标未前进时视为服务端异常。 */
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

    /** 创建会话并切为 active，清空 Reducer 消息列表。 */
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

    // 挂载：拉会话列表，无 active 则 createSession；卸载时递增 generation 作废分页。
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

    // 切换 activeSessionId 时重载该会话历史（含 pendingInterrupts → approvals）。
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

    const useSessionHeader = workspaceClassName?.includes("codex-workspace") ?? false;
    const panelLayout = layout === "panel";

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

    /** 更新会话标题并同步本地列表项。 */
    const renameSession = async (sessionId: string, title: string) => {
        const updated = await transport.updateSession(sessionId, { title });
        setSessions((current) =>
            current.map((session) => (session.id === sessionId ? updated : session)),
        );
    };

    /** 删除会话；若删的是当前会话则清空消息并切到剩余首条。 */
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

    /** 保存归档状态，再移动本地条目；失败时保留当前列表。 */
    const changeSessionArchive = async (sessionId: string, archived: boolean) => {
        if (sessionBusy || archiveBusy || (archiveOpen && archiveLoading)) return;
        setArchiveBusy(true);
        setRestoreError(false);
        setError(undefined);
        try {
            const updated = await transport.updateSession(sessionId, { archived });
            if (sessionTransportRef.current !== transport) return;

            if (archived) {
                // 阻止归档前发出的分页请求重新带回此会话。
                removedSessionIds.current.add(sessionId);
                setSessions((current) => current.filter((session) => session.id !== sessionId));
                setArchivedSessions((current) => [updated, ...current]);
                if (activeSessionRef.current === sessionId) {
                    dispatch({ type: "reset", messages: [] });
                    const next = sessions.find((session) => session.id !== sessionId);
                    setActiveSessionId(next?.id);
                    if (next === undefined) setLoading(false);
                }
            } else {
                removedSessionIds.current.delete(sessionId);
                setArchivedSessions((current) =>
                    current.filter((session) => session.id !== sessionId),
                );
                setSessions((current) =>
                    mergeSessionItems(current, [updated], true, removedSessionIds.current),
                );
            }
        } catch {
            if (sessionTransportRef.current === transport) {
                if (archived) setError("归档失败，请重试。");
                else setRestoreError(true);
            }
        } finally {
            setArchiveBusy(false);
        }
    };

    const sessionItems = sessions.map((session) => ({
        key: session.id,
        label: session.title,
        disabled: sessionBusy || archiveBusy || sessionAction !== undefined,
    }));

    /** 最近会话的操作菜单。 */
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
            {
                key: "archive",
                label: "归档",
                icon: <InboxOutlined />,
                disabled: sessionBusy || archiveBusy || (archiveOpen && archiveLoading),
            },
            { key: "delete", label: "删除", icon: <DeleteOutlined />, danger: true },
        ],
        onClick: ({ key }: { key: string }) => {
            const session = sessions.find((item) => item.id === conversation.key);
            if (session === undefined || archiveBusy) return;
            if (key === "archive") {
                void changeSessionArchive(session.id, true);
                return;
            }
            if (key !== "rename" && key !== "delete") return;
            setSessionListOpen(false);
            setSessionAction({ type: key, session });
        },
    });
    // 存在待处理/提交中 interrupt 时锁定 Composer，避免与 resume 并发。
    const hasPendingApproval = state.messages.some((message) =>
        message.approvals.some(
            (approval) => approval.status === "pending" || approval.status === "submitting",
        ),
    );

    const sessionListFooter =
        sessions.length > 0 || sessionPage.hasMore || sessionPage.error ? (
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
    const activeSessionMenu = activeSessionId ? sessionMenu({ key: activeSessionId }) : undefined;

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
                <aside className="assistant-conversations" aria-label="会话列表" title="会话列表">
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
                            {renderTrajectory ? (
                                conversationTabs
                            ) : (
                                <div className="assistant-session-title">
                                    <FolderOutlined aria-hidden />
                                    <span
                                        className="assistant-session-title-text"
                                        title={activeSessionTitle}
                                    >
                                        {activeSessionTitle}
                                    </span>
                                </div>
                            )}
                            <div className="assistant-session-actions">
                                {showArchiveDrawer && (
                                    <Button
                                        type="text"
                                        icon={<InboxOutlined />}
                                        disabled={archiveBusy}
                                        onClick={() => {
                                            setArchiveLoading(true);
                                            setArchiveOpen(true);
                                        }}
                                    >
                                        我的归档
                                    </Button>
                                )}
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
                                    title="新建会话"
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
                                    title="新建会话"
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
                {!useSessionHeader && conversationTabs}
                {error && <OperationFeedback content={error} />}
                <div className="assistant-live-region" aria-live="polite">
                    {state.activeRunId ? "助手正在执行" : "助手已就绪"}
                </div>
                <div
                    className="assistant-chat-scroll"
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
                {/* 轨迹只读浏览时隐藏整个输入区，保留挂载以保存草稿和附件状态。 */}
                <div
                    className="assistant-composer-region"
                    hidden={conversationView === "trajectory"}
                >
                    <div className="assistant-composer-shell">
                        {/* 切换会话时 remount Composer，清空附件队列与输入草稿。 */}
                        <ChatComposer
                            preferencesSlot={
                                transport.expressionPreferences ? (
                                    <ExpressionPreferencesSettings
                                        request={(input) => transport.expressionPreferences!(input)}
                                    />
                                ) : undefined
                            }
                            key={activeSessionId ?? "new-session"}
                            loading={state.activeRunId !== undefined}
                            disabled={
                                hasPendingApproval ||
                                archiveBusy ||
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
            {showArchiveDrawer && (
                <Drawer
                    title="我的归档会话"
                    placement="right"
                    size="min(420px, 100%)"
                    open={archiveOpen}
                    onClose={() => setArchiveOpen(false)}
                    zIndex={ASSISTANT_OVERLAY_Z_INDEX}
                    destroyOnHidden
                >
                    <div aria-live="polite">
                        {restoreError && <OperationFeedback content="恢复会话失败，请重试。" />}
                        {archiveLoading ? (
                            <p className="assistant-session-menu-empty">正在加载归档…</p>
                        ) : archiveError ? (
                            <p className="assistant-session-menu-empty">
                                归档加载失败，请重新展开。
                            </p>
                        ) : archivedSessions.length === 0 ? (
                            <p className="assistant-session-menu-empty">暂无已归档会话</p>
                        ) : (
                            <ul className="assistant-session-archive-list">
                                {archivedSessions.map((session) => (
                                    <li key={session.id}>
                                        <span title={session.title}>{session.title}</span>
                                        <Button
                                            size="small"
                                            type="link"
                                            aria-label={`恢复会话：${session.title}`}
                                            disabled={sessionBusy || archiveBusy}
                                            onClick={() =>
                                                void changeSessionArchive(session.id, false)
                                            }
                                        >
                                            恢复
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </Drawer>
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
}
