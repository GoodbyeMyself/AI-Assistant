/** 消息列表：Bubble 渲染、欢迎页、会话导航轨与自动滚底策略。 */

import type { ChatAgentPort, RunFeedback } from "@assistant/assistant-transport";
import type { AgUiEvent, HostNavigationAction, A2uiFormAction } from "@assistant/contracts";
import { Bubble } from "@ant-design/x";
import { Tag, Button, Input, Modal, Space, Typography } from "antd";
import { MessageActions, type Reaction } from "../../components/message-actions.js";
import { OperationFeedback } from "../../components/OperationFeedback.js";
import { useCopyToClipboard } from "../../hooks/use-copy-to-clipboard.js";

import { AssistantIndependentWelcome } from "./AssistantIndependentWelcome.js";
import { MessageAttachments } from "./MessageAttachments.js";
import { useAnswerPresentation } from "./useAnswerPresentation.js";
import { useMessageWindow } from "./use-message-window.js";
import { ConversationMap } from "./conversation-map/ConversationMap.js";
import { conversationMapEntries } from "./conversation-map/model.js";
import { useConversationMap } from "./conversation-map/use-conversation-map.js";
import {
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type ComponentRef,
    type CSSProperties,
} from "react";

import { EvidencePanel } from "../../evidence/EvidencePanel.js";
import { ExecutionTimeline } from "../../execution/ExecutionTimeline.js";
import { formatExecutionDuration } from "../../execution/duration.js";
import { AssistantViewRenderer } from "../../view/AssistantViewRenderer.js";
import { ApprovalCard } from "../approvals/ApprovalCard.js";
import { A2uiFormCard } from "../approvals/A2uiFormCard.js";
import type { ApprovalRequest, ChatMessage } from "../state/types.js";

const bubbleRoles = {
    user: {
        placement: "end" as const,
        variant: "filled" as const,
        shape: "corner" as const,
        styles: {
            content: {
                backgroundColor: "#f3f4f6",
                color: "rgba(0, 0, 0, 0.88)",
            },
        },
    },
    ai: {
        placement: "start" as const,
        variant: "borderless" as const,
        shape: "corner" as const,
        footerPlacement: "outer-start" as const,
        styles: {
            content: {
                backgroundColor: "transparent",
                padding: 0,
                border: "none",
                borderRadius: 0,
                boxShadow: "none",
            },
        },
    },
};

/** 复制时将 [[evidence:…]] 替换为与面板一致的序号，避免复制 opaque id。 */
function AssistantMessageActions({
    content,
    referenceIds,
    runId,
    initialFeedback,
    durationMs,
    transport,
}: {
    content: string;
    referenceIds: readonly string[];
    runId: string | undefined;
    initialFeedback: RunFeedback | undefined;
    durationMs: number | undefined;
    transport: ChatAgentPort<AgUiEvent>;
}) {
    const [savedFeedback, setFeedback] = useState<RunFeedback | null>();
    const feedback = savedFeedback === undefined ? initialFeedback : savedFeedback;
    const [rating, setRating] = useState<Reaction>(null);
    const [note, setNote] = useState("");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();
    /** 保存或撤回成功后再更新回复下方的状态。 */
    async function submitFeedback(input: Pick<RunFeedback, "rating" | "note"> | null) {
        if (!runId || !transport.runFeedback || saving) return;
        setSaving(true);
        setError(undefined);
        try {
            setFeedback(await transport.runFeedback(runId, input));
            setRating(null);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "保存反馈失败，请重试。");
        } finally {
            setSaving(false);
        }
    }

    const { isCopied, copyToClipboard } = useCopyToClipboard();
    const text = content
        .trim()
        .replace(/\[\[evidence:([^\]\r\n]*)\]\]/g, (_marker: string, referenceId: string) => {
            const index = referenceIds.indexOf(referenceId);
            return index >= 0 ? `[${index + 1}]` : "";
        });
    if (text.length === 0) return null;
    const duration = formatExecutionDuration(durationMs);
    return (
        <>
            <div className="assistant-message-footer">
                <MessageActions
                    className="assistant-ai-elements assistant-message-actions"
                    copied={isCopied}
                    reaction={feedback?.rating ?? null}
                    regenerating={false}
                    onCopy={() => copyToClipboard(text)}
                    {...(runId && transport.runFeedback
                        ? {
                              onReactionChange: (next: Reaction) => {
                                  setNote(feedback?.note ?? "");
                                  setRating(next ?? feedback?.rating ?? null);
                              },
                          }
                        : {})}
                />
                {duration && <span className="assistant-message-duration">用时 {duration}</span>}
            </div>
            <OperationFeedback content={error} />
            <Modal
                title={rating === "up" ? "回答有帮助" : "回答无帮助"}
                open={rating !== null}
                onCancel={() => setRating(null)}
                closable={!saving}
                mask={{ closable: !saving }}
                footer={[
                    feedback && (
                        <Button
                            key="remove"
                            disabled={saving}
                            onClick={() => void submitFeedback(null)}
                        >
                            撤回反馈
                        </Button>
                    ),
                    <Button
                        key="save"
                        type="primary"
                        loading={saving}
                        onClick={() => rating && void submitFeedback({ rating, note })}
                    >
                        保存反馈
                    </Button>,
                ]}
            >
                <p>反馈保留 30 天，平台管理员可查看你填写的说明。</p>
                <Input.TextArea
                    aria-label="可选说明"
                    placeholder="可选说明"
                    value={note}
                    maxLength={500}
                    disabled={saving}
                    onChange={(event) => setNote(event.target.value)}
                />
                <Typography.Text
                    type="secondary"
                    style={{ display: "block", marginTop: 4, textAlign: "end" }}
                >
                    {note.length} / 500
                </Typography.Text>
            </Modal>
        </>
    );
}

/** 单条助手消息：执行时间线、Evidence 正文、View、审批卡片的分层展示。 */
function AssistantMessageBody({
    message,
    transport,
    onApproval,
    onHostAction,
    compactEvidenceOverlay,
}: {
    message: ChatMessage;
    transport: ChatAgentPort<AgUiEvent>;
    onApproval: (
        approval: ApprovalRequest,
        decision: "approved" | "rejected",
        form?: A2uiFormAction,
    ) => void;
    onHostAction?: (action: HostNavigationAction) => void;
    compactEvidenceOverlay?: boolean;
}) {
    const presentation = useAnswerPresentation(message.content, message.status);
    const isStreaming = message.status === "loading";
    const manualCompaction = message.executionSteps.some((step) =>
        step.key.startsWith("commentary:manual-compaction:"),
    );
    if (manualCompaction)
        return <ExecutionTimeline steps={message.executionSteps} status={message.status} />;

    // 流式或打字机未结束时只展示时间线与 Evidence 流，避免半成品 View/审批闪烁。
    const showStructuredResults = !isStreaming && !presentation.presenting;

    // 分隔线跟随实际显示的输出，避免打字机尚未出字时提前出现。
    const hasVisibleOutput =
        presentation.text.trim().length > 0 || (showStructuredResults && message.views.length > 0);

    return (
        <Space
            orientation="vertical"
            size={12}
            className="assistant-message-content"
            data-has-visible-output={hasVisibleOutput}
        >
            <ExecutionTimeline
                steps={message.executionSteps}
                progressKey={`${message.id}:${message.progressEventId ?? "initial"}`}
                approvals={message.approvals}
                status={message.status}
                answer={message.content}
                answering={
                    message.content.trim().length > 0 ||
                    (showStructuredResults && message.views.length > 0)
                }
            />
            <EvidencePanel
                answer={presentation.text}
                streaming={isStreaming || presentation.presenting}
                referenceIds={message.evidenceIds}
                transport={transport}
                {...(compactEvidenceOverlay ? { compactOverlay: true } : {})}
            >
                {showStructuredResults &&
                message.views.length > 0 &&
                (message.status === "error" || message.status === "abort") ? (
                    <Tag color="gold">本轮执行未完成，下方仅为已生成的部分结果</Tag>
                ) : null}
                {showStructuredResults
                    ? message.views.map((view) => (
                          <AssistantViewRenderer
                              key={view.viewId}
                              value={view}
                              {...(onHostAction === undefined ? {} : { onHostAction })}
                          />
                      ))
                    : null}
                {message.approvals.map((approval) =>
                    approval.form === undefined ? (
                        <ApprovalCard
                            key={approval.id}
                            approval={approval}
                            onDecision={onApproval}
                        />
                    ) : (
                        <A2uiFormCard
                            key={approval.id}
                            approval={approval}
                            onDecision={onApproval}
                        />
                    ),
                )}
            </EvidencePanel>
        </Space>
    );
}

export function MessageList({
    messages,
    transport,
    objectName,
    prompts,
    onPrompt,
    onApproval,
    onHostAction,
    compactEvidenceOverlay,
    welcomeVariant,
    welcomeTitle,
    welcomeDescription,
    olderHistory,
}: {
    messages: ChatMessage[];
    transport: ChatAgentPort<AgUiEvent>;
    objectName?: string;
    prompts?: readonly string[];
    onPrompt?: (value: string) => void;
    compactEvidenceOverlay?: boolean;
    welcomeVariant?: "panel" | "independent";
    welcomeTitle?: string;
    welcomeDescription?: string;
    olderHistory?: { loading: boolean; error: boolean; load: () => Promise<void> };
    onApproval: (
        approval: ApprovalRequest,
        decision: "approved" | "rejected",
        form?: A2uiFormAction,
    ) => void;
    onHostAction?: (action: HostNavigationAction) => void;
}) {
    const sessionId = messages.find((message) => message.sessionId)?.sessionId;
    const [sessionFeedback, setSessionFeedback] = useState<{
        sessionId: string;
        items: Map<string, RunFeedback>;
    }>();
    useEffect(() => {
        if (!sessionId || !transport.sessionFeedback) return;
        let active = true;
        void transport
            .sessionFeedback(sessionId)
            .then(({ items }) => {
                if (active)
                    setSessionFeedback({
                        sessionId,
                        items: new Map(items.map((item) => [item.runId, item])),
                    });
            })
            .catch(() => {
                // 反馈读取失败不阻断消息和复制功能。
            });
        return () => {
            active = false;
        };
    }, [sessionId, transport]);

    const listRef = useRef<ComponentRef<typeof Bubble.List>>(null);
    const followBottom = useRef(true);
    const olderRef = useRef(olderHistory);
    olderRef.current = olderHistory;
    const historyAnchor = useRef<{ scroller: HTMLElement; node: Element; top: number } | undefined>(
        undefined,
    );
    const firstMessageId = messages[0]?.id;
    const windowed = useMessageWindow(listRef, messages, Boolean(olderHistory));
    const windowActive = useRef(windowed.active);
    windowActive.current = windowed.active;
    const mapEntries = useMemo(() => conversationMapEntries(messages), [messages]);
    const map = useConversationMap(mapEntries, listRef, followBottom, windowed.jumpTo);
    const hasMessages = messages.length > 0;
    const latestUserMessageId = messages.findLast((message) => message.role === "user")?.id;

    /** 在旧页插入后的同一帧还原可见气泡的位置。 */
    useLayoutEffect(() => {
        const anchor = historyAnchor.current;
        if (!anchor || windowActive.current) return;

        let frame = 0;
        let remaining = 3;
        const align = () => {
            if (historyAnchor.current !== anchor || !anchor.node.isConnected) return;
            anchor.scroller.scrollTop += anchor.node.getBoundingClientRect().top - anchor.top;
            // 离屏气泡进入视口后会用实测高度替换估计值，再校正一次读点。
            if (remaining-- > 0) frame = requestAnimationFrame(align);
            else historyAnchor.current = undefined;
        };
        align();
        return () => cancelAnimationFrame(frame);
    }, [firstMessageId]);

    /** 使用实际发生滚动的容器定位首个可见气泡。 */
    const rememberHistoryAnchor = (scroller: HTMLElement) => {
        const viewport = scroller.getBoundingClientRect();
        const bubbles = listRef.current?.nativeElement?.querySelectorAll(".ant-bubble") ?? [];
        const node = Array.from(bubbles).find((bubble) => {
            const rect = bubble.getBoundingClientRect();
            return rect.bottom > viewport.top && rect.top < viewport.bottom;
        });
        if (node) historyAnchor.current = { scroller, node, top: node.getBoundingClientRect().top };
    };

    /** 顶部滚动和按钮复用同一加载入口；失败后由按钮明确重试。 */
    const requestOlder = (scroller: HTMLElement | undefined, automatic: boolean) => {
        const page = olderRef.current;
        if (!page || page.loading || (automatic && page.error)) return;
        followBottom.current = false;
        if (scroller && !windowActive.current) rememberHistoryAnchor(scroller);
        void page.load();
    };

    useLayoutEffect(() => {
        const root = listRef.current?.nativeElement;
        if (!root) return;
        const inner =
            listRef.current?.scrollBoxNativeElement ??
            root.querySelector<HTMLElement>(".ant-bubble-list-scroll-box");
        const content = root.querySelector<HTMLElement>(".ant-bubble-list-scroll-content");
        const outer = root.closest<HTMLElement>(".assistant-chat-scroll");
        const composer = outer
            ?.closest(".assistant-chat-body--full-scroll")
            ?.querySelector<HTMLElement>(":scope > .assistant-composer-region");
        const scrollPositions = new Map<
            HTMLElement,
            { top: number; height: number; viewport: number }
        >();

        /** 记录各滚动容器位置，用于区分用户上滑与内容增高触发的 scroll。 */
        const rememberPosition = (element: HTMLElement) =>
            scrollPositions.set(element, {
                top: element.scrollTop,
                height: element.scrollHeight,
                viewport: element.clientHeight,
            });
        let frame: number | undefined;

        /** 在 followBottom 为真时合并到下一帧滚到底，避免 ResizeObserver 风暴。 */
        const scheduleScroll = () => {
            if (!followBottom.current || frame !== undefined) return;
            frame = requestAnimationFrame(() => {
                frame = undefined;
                if (!followBottom.current) return;
                for (const element of [inner, outer]) {
                    if (!element) continue;
                    element.scrollTop = element.scrollHeight;
                    rememberPosition(element);
                }
            });
        };

        /** 用户主动上滑则停止自动贴底；接近底部且向下滚动时恢复贴底。 */
        const onScroll = (event: Event) => {
            const element = event.currentTarget as HTMLElement;
            const previous = scrollPositions.get(element);
            rememberPosition(element);
            if (historyAnchor.current?.scroller === element && olderRef.current?.loading)
                rememberHistoryAnchor(element);
            if (element.scrollHeight <= element.clientHeight) return;
            if (
                previous &&
                element.scrollTop < previous.top &&
                element.scrollHeight === previous.height &&
                element.clientHeight === previous.viewport
            ) {
                followBottom.current = false;
                if (element.scrollTop < 80) requestOlder(element, true);
            } else if (
                element.scrollHeight - element.scrollTop - element.clientHeight < 48 &&
                (!previous || element.scrollTop > previous.top)
            )
                followBottom.current = true;
        };

        // React/打字机可能在 scroll 事件前改变布局；明确向上滚轮则立即取消排队中的贴底。
        const onWheel = (event: WheelEvent) => {
            if (!olderRef.current?.loading) historyAnchor.current = undefined;
            if (event.deltaY >= 0) return;
            followBottom.current = false;
            const element = event.currentTarget as HTMLElement;
            if (element.scrollTop < 80 && element.scrollHeight > element.clientHeight)
                requestOlder(element, true);
        };

        /** 展开执行时间线详情时不再强制贴底，避免折叠动画与用户阅读冲突。 */
        const onDisclosure = (event: Event) => {
            if (
                event.target instanceof Element &&
                event.target.closest(".assistant-execution button")
            ) {
                followBottom.current = false;
            }
        };
        followBottom.current = true;

        // 观察内容区高度变化（含 SSE 结束后的打字机），而不只观察固定视口。
        const observer = new ResizeObserver(scheduleScroll);
        for (const element of [content, root, outer, composer]) {
            if (element) observer.observe(element);
        }
        for (const element of [inner, outer]) {
            if (element) rememberPosition(element);
        }
        // 视口尺寸不变但子节点增删/字符更新时仍需贴底（例如 typewriter 逐字输出）。
        const mutations = new MutationObserver(scheduleScroll);
        mutations.observe(root, { childList: true, characterData: true, subtree: true });
        inner?.addEventListener("scroll", onScroll, { passive: true });
        outer?.addEventListener("scroll", onScroll, { passive: true });
        inner?.addEventListener("wheel", onWheel, { passive: true });
        outer?.addEventListener("wheel", onWheel, { passive: true });
        root.addEventListener("click", onDisclosure, true);
        scheduleScroll();
        return () => {
            observer.disconnect();
            mutations.disconnect();
            if (frame !== undefined) cancelAnimationFrame(frame);
            inner?.removeEventListener("scroll", onScroll);
            inner?.removeEventListener("wheel", onWheel);
            outer?.removeEventListener("scroll", onScroll);
            outer?.removeEventListener("wheel", onWheel);
            root.removeEventListener("click", onDisclosure, true);
        };
    }, [hasMessages, latestUserMessageId]);
    if (
        messages.length === 0 &&
        prompts !== undefined &&
        onPrompt !== undefined &&
        welcomeVariant === "independent"
    )
        return (
            <AssistantIndependentWelcome
                variant="independent"
                title={welcomeTitle ?? "携手 Copilot AI，从深度洞察走向高效行动。"}
                description={
                    welcomeDescription ?? "基于当前页面与授权数据，协助你完成质量、趋势与异常分析。"
                }
                {...(objectName === undefined ? {} : { objectName })}
                prompts={prompts}
                onPrompt={onPrompt}
            />
        );
    if (
        messages.length === 0 &&
        prompts !== undefined &&
        onPrompt !== undefined &&
        welcomeVariant === "panel"
    )
        return (
            <AssistantIndependentWelcome
                variant="panel"
                title={welcomeTitle ?? "携手 Copilot AI，从深度洞察走向高效行动。"}
                description={welcomeDescription ?? "结合当前页面上下文，快速开始可信分析。"}
                {...(objectName === undefined ? {} : { objectName })}
                prompts={prompts}
                onPrompt={onPrompt}
            />
        );
    if (messages.length === 0)
        return (
            <AssistantIndependentWelcome
                title={welcomeTitle ?? "携手 Copilot AI，从深度洞察走向高效行动。"}
                description={
                    welcomeDescription ??
                    "选择业务对象或带上页面上下文后，询问数据质量、趋势或异常。"
                }
                {...(objectName === undefined ? {} : { objectName })}
                prompts={[]}
                onPrompt={() => {}}
            />
        );
    return (
        <div
            className={`assistant-conversation-thread${mapEntries.length ? " assistant-conversation-thread--with-map" : ""}${olderHistory ? " assistant-conversation-thread--paged" : ""}`}
        >
            <ConversationMap
                entries={mapEntries}
                activeId={map.activeId}
                visibleIds={map.visibleIds}
                onSelect={map.select}
            />
            {olderHistory && (
                <div className="assistant-history-page-control">
                    <Button
                        type="text"
                        size="small"
                        loading={olderHistory.loading}
                        onClick={() => {
                            const inner = listRef.current?.scrollBoxNativeElement;
                            const outer =
                                listRef.current?.nativeElement?.closest<HTMLElement>(
                                    ".assistant-chat-scroll",
                                );
                            requestOlder(
                                inner && inner.scrollHeight > inner.clientHeight
                                    ? inner
                                    : (outer ?? undefined),
                                false,
                            );
                        }}
                    >
                        {olderHistory.error ? "加载失败，重试" : "加载更早消息"}
                    </Button>
                </div>
            )}
            <Bubble.List
                className={`assistant-message-list${windowed.active ? " assistant-message-list--virtual" : ""}`}
                ref={listRef}
                style={
                    {
                        "--assistant-message-padding-before": `${windowed.paddingBefore}px`,
                        "--assistant-message-padding-after": `${windowed.paddingAfter}px`,
                    } as CSSProperties
                }
                autoScroll={false}
                role={bubbleRoles}
                items={windowed.rows.map(({ message, index, gapBefore }) => {
                    const isAssistant = message.role === "assistant";
                    const showActions =
                        isAssistant &&
                        message.status !== "loading" &&
                        !message.executionSteps.some((step) =>
                            step.key.startsWith("commentary:manual-compaction:"),
                        ) &&
                        message.content.trim().length > 0;
                    return {
                        key: message.id,
                        "data-index": index,
                        role: isAssistant ? "ai" : "user",
                        ...(gapBefore > 0
                            ? {
                                  styles: {
                                      ...bubbleRoles[isAssistant ? "ai" : "user"].styles,
                                      root: { marginBlockStart: gapBefore },
                                  },
                              }
                            : {}),
                        status: message.status,
                        streaming: message.status === "loading",
                        ...(showActions
                            ? {
                                  footer: (
                                      <AssistantMessageActions
                                          key={message.runId}
                                          content={message.content}
                                          referenceIds={message.evidenceIds}
                                          runId={message.runId}
                                          durationMs={
                                              message.executionSteps.find(
                                                  (step) => step.key === "run",
                                              )?.durationMs
                                          }
                                          initialFeedback={
                                              sessionFeedback?.sessionId === sessionId &&
                                              message.runId
                                                  ? sessionFeedback?.items.get(message.runId)
                                                  : undefined
                                          }
                                          transport={transport}
                                      />
                                  ),
                              }
                            : {}),
                        content: (
                            <div
                                className="assistant-conversation-message"
                                data-conversation-message-id={message.id}
                            >
                                {isAssistant ? (
                                    <AssistantMessageBody
                                        message={message}
                                        transport={transport}
                                        onApproval={onApproval}
                                        {...(compactEvidenceOverlay
                                            ? { compactEvidenceOverlay: true }
                                            : {})}
                                        {...(onHostAction === undefined ? {} : { onHostAction })}
                                    />
                                ) : (
                                    <Space orientation="vertical" size={8}>
                                        {message.content}
                                        {message.sessionId &&
                                            Boolean(message.attachments?.length) && (
                                                <MessageAttachments
                                                    files={message.attachments!}
                                                    runId={message.runId}
                                                    sessionId={message.sessionId}
                                                    transport={transport}
                                                />
                                            )}
                                    </Space>
                                )}
                            </div>
                        ),
                    };
                })}
            />
        </div>
    );
}
