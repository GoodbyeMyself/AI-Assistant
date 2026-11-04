/** 消息列表模块，负责 chat/messages 下的实现。 */

import type { ChatAgentPort } from "@assistant/assistant-transport";
import type { AgUiEvent, HostNavigationAction, A2uiFormAction } from "@assistant/contracts";
import { UserOutlined } from "@ant-design/icons";
import { Bubble } from "@ant-design/x";
import { Alert, Avatar, Space } from "antd";
import { AssistantBrandIcon } from "../../AssistantBrandIcon.js";
import { MessageActions, type Reaction } from "../../components/message-actions.js";
import { useCopyToClipboard } from "../../hooks/use-copy-to-clipboard.js";

import { AssistantIndependentWelcome } from "./AssistantIndependentWelcome.js";
import { MessageAttachments } from "./MessageAttachments.js";
import { useAnswerPresentation } from "./useAnswerPresentation.js";
import { ConversationMap } from "./conversation-map/ConversationMap.js";
import { conversationMapEntries } from "./conversation-map/model.js";
import { useConversationMap } from "./conversation-map/use-conversation-map.js";
import { useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from "react";

import { EvidencePanel } from "../../evidence/EvidencePanel.js";
import { ExecutionTimeline } from "../../execution/ExecutionTimeline.js";
import { AssistantViewRenderer } from "../../view/AssistantViewRenderer.js";
import { ApprovalCard } from "../approvals/ApprovalCard.js";
import { A2uiFormCard } from "../approvals/A2uiFormCard.js";
import type { ApprovalRequest, ChatMessage } from "../state/types.js";

const bubbleRoles = {
    user: {
        placement: "end" as const,
        variant: "filled" as const,
        shape: "corner" as const,
        avatar: (
            <Avatar
                style={{ backgroundColor: "#f1f2f4", color: "#8a8f98" }}
                icon={<UserOutlined />}
            />
        ),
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
        avatar: (
            <span className="assistant-message-brand-avatar" role="img" aria-label="助手">
                <AssistantBrandIcon />
            </span>
        ),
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

/** 渲染助手消息Actions组件。 */
function AssistantMessageActions({
    content,
    referenceIds,
}: {
    content: string;
    referenceIds: readonly string[];
}) {
    const [reaction, setReaction] = useState<Reaction>(null);
    const { isCopied, copyToClipboard } = useCopyToClipboard();
    const text = content
        .trim()
        .replace(/\[\[evidence:([^\]\r\n]*)\]\]/g, (_marker: string, referenceId: string) => {
            const index = referenceIds.indexOf(referenceId);
            return index >= 0 ? `[${index + 1}]` : "";
        });
    if (text.length === 0) return null;
    return (
        <MessageActions
            className="assistant-ai-elements assistant-message-actions"
            copied={isCopied}
            reaction={reaction}
            regenerating={false}
            onCopy={() => copyToClipboard(text)}
            onReactionChange={setReaction}
        />
    );
}

/** 渲染助手消息正文组件。 */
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
    const showStructuredResults = !isStreaming && !presentation.presenting;

    return (
        <Space orientation="vertical" size={12} className="assistant-message-content">
            <ExecutionTimeline
                steps={message.executionSteps}
                approvals={message.approvals}
                status={message.status}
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
                    <Alert
                        type="warning"
                        showIcon
                        title="本轮执行未完成，下方仅为已生成的部分结果"
                    />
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

/** 渲染消息列表组件。 */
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
    onApproval: (
        approval: ApprovalRequest,
        decision: "approved" | "rejected",
        form?: A2uiFormAction,
    ) => void;
    onHostAction?: (action: HostNavigationAction) => void;
}) {
    const listRef = useRef<ComponentRef<typeof Bubble.List>>(null);
    const followBottom = useRef(true);
    const mapEntries = useMemo(() => conversationMapEntries(messages), [messages]);
    const map = useConversationMap(mapEntries, listRef, followBottom);
    const hasMessages = messages.length > 0;
    const latestUserMessageId = messages.findLast((message) => message.role === "user")?.id;
    useLayoutEffect(() => {
        const root = listRef.current?.nativeElement;
        if (!root) return;
        const inner =
            listRef.current?.scrollBoxNativeElement ??
            root.querySelector<HTMLElement>(".ant-bubble-list-scroll-box");
        const content = root.querySelector<HTMLElement>(".ant-bubble-list-scroll-content");
        const outer = root.closest<HTMLElement>(".assistant-chat-scroll");
        const scrollPositions = new Map<
            HTMLElement,
            { top: number; height: number; viewport: number }
        >();

        /** 提供rememberPosition。 */
        const rememberPosition = (element: HTMLElement) =>
            scrollPositions.set(element, {
                top: element.scrollTop,
                height: element.scrollHeight,
                viewport: element.clientHeight,
            });
        let frame: number | undefined;

        /** 提供scheduleScroll。 */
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

        /** 响应Scroll。 */
        const onScroll = (event: Event) => {
            const element = event.currentTarget as HTMLElement;
            const previous = scrollPositions.get(element);
            rememberPosition(element);
            if (element.scrollHeight <= element.clientHeight) return;
            if (
                previous &&
                element.scrollTop < previous.top &&
                element.scrollHeight === previous.height &&
                element.clientHeight === previous.viewport
            )
                followBottom.current = false;
            else if (
                element.scrollHeight - element.scrollTop - element.clientHeight < 48 &&
                (!previous || element.scrollTop > previous.top)
            )
                followBottom.current = true;
        };

        // React/typewriter layout may grow or shrink before its scroll event arrives.
        // An explicit upward wheel gesture cancels a queued pin immediately.
        const onWheel = (event: WheelEvent) => {
            if (event.deltaY < 0) followBottom.current = false;
        };

        /** 响应Disclosure。 */
        const onDisclosure = (event: Event) => {
            if (
                event.target instanceof Element &&
                event.target.closest(".assistant-execution button")
            ) {
                followBottom.current = false;
            }
        };
        followBottom.current = true;
        // The answer's typewriter keeps changing child layout after messages stop updating.
        // Observe the growing content, not only the fixed-height scroll viewport.
        const observer = new ResizeObserver(scheduleScroll);
        for (const element of [content, root, outer]) {
            if (element) observer.observe(element);
        }
        for (const element of [inner, outer]) {
            if (element) rememberPosition(element);
        }
        // A fixed-size viewport can gain overflow without changing its border box.
        // Also watch rendered text/cards, including typewriter updates after SSE ends.
        const mutations = new MutationObserver(scheduleScroll);
        mutations.observe(root, { childList: true, characterData: true, subtree: true });
        inner?.addEventListener("scroll", onScroll, { passive: true });
        outer?.addEventListener("scroll", onScroll, { passive: true });
        outer?.addEventListener("wheel", onWheel, { passive: true });
        root.addEventListener("click", onDisclosure, true);
        scheduleScroll();
        return () => {
            observer.disconnect();
            mutations.disconnect();
            if (frame !== undefined) cancelAnimationFrame(frame);
            inner?.removeEventListener("scroll", onScroll);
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
            className={`assistant-conversation-thread${mapEntries.length ? " assistant-conversation-thread--with-map" : ""}`}
        >
            <ConversationMap
                entries={mapEntries}
                activeId={map.activeId}
                visibleIds={map.visibleIds}
                onSelect={map.select}
            />
            <Bubble.List
                className="assistant-message-list"
                ref={listRef}
                autoScroll={false}
                role={bubbleRoles}
                items={messages.map((message) => {
                    const isAssistant = message.role === "assistant";
                    const showActions =
                        isAssistant &&
                        message.status !== "loading" &&
                        message.content.trim().length > 0;
                    return {
                        key: message.id,
                        role: isAssistant ? "ai" : "user",
                        status: message.status,
                        streaming: message.status === "loading",
                        ...(showActions
                            ? {
                                  footer: (
                                      <AssistantMessageActions
                                          content={message.content}
                                          referenceIds={message.evidenceIds}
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
