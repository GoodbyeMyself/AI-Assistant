/**
 * 会话导航轨 Hook：监听消息列表布局/滚动，计算 activeId 与 visibleIds。
 * 与 MessageList 共享 followBottom，跳转历史轮次时关闭自动贴底。
 */

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { conversationMapPosition, type ConversationMapEntry } from "./model.js";

/** Bubble.List ref 暴露的 DOM，用于测量刻度与 scrollIntoView。 */
interface MessageListHandle {
    nativeElement: HTMLElement;
    scrollBoxNativeElement?: HTMLElement;
}

/**
 * @param entries - `conversationMapEntries` 输出；轮次 id 为用户 message.id
 * @param list - MessageList 中 Bubble.List 的 ref
 * @param followBottom - MessageList 自动滚底标志，select 时会置 false
 */
export function useConversationMap(
    entries: readonly ConversationMapEntry[],
    list: RefObject<MessageListHandle | null>,
    followBottom: RefObject<boolean>,
    jumpTo?: (id: string) => void,
) {
    const entriesRef = useRef(entries);
    entriesRef.current = entries;
    const jumpRef = useRef(jumpTo);
    jumpRef.current = jumpTo;

    // 轮次 id 序列变化时重绑 observer；避免 entries 引用变而内容相同导致重复订阅。
    const identity = JSON.stringify(entries.map((entry) => entry.id));
    const [position, setPosition] = useState<{
        activeId: string | undefined;
        visibleIds: string[];
    }>({
        activeId: undefined,
        visibleIds: [],
    });

    useLayoutEffect(() => {
        const root = list.current?.nativeElement;
        if (!root || entriesRef.current.length === 0) return;

        // Bubble.List 的 scroll-box ref 可能在首次 layout effect 之后才挂载。
        const scrollBox = () =>
            root.querySelector<HTMLElement>(".ant-bubble-list-scroll-box") ?? root;
        const outer = root.closest<HTMLElement>(".assistant-chat-scroll");
        const composer = outer
            ?.closest(".assistant-chat-body--full-scroll")
            ?.querySelector<HTMLElement>(":scope > .assistant-composer-region");
        const content = root.querySelector<HTMLElement>(".ant-bubble-list-scroll-content") ?? root;
        const scrollHost = outer ?? root;
        let frame: number | undefined;

        const measure = () => {
            frame = undefined;
            const viewport = scrollBox().getBoundingClientRect();
            const clip = outer?.getBoundingClientRect() ?? viewport;

            const nodes = new Map(
                [...root.querySelectorAll<HTMLElement>("[data-conversation-message-id]")].map(
                    (node) => [node.dataset["conversationMessageId"], node],
                ),
            );

            // 仅测量仍挂在 DOM 上的用户轮次节点；未渲染的 entry 不参与 bounds。
            const turns = entriesRef.current.flatMap((entry) => {
                const node = nodes.get(entry.id);
                return node ? [{ id: entry.id, top: node.getBoundingClientRect().top }] : [];
            });
            const end = content.getBoundingClientRect().bottom;

            const next = conversationMapPosition(
                turns.map((turn, index) => ({
                    ...turn,
                    bottom: turns[index + 1]?.top ?? Math.max(end, turn.top + 1),
                })),
                {
                    top: Math.max(viewport.top, clip.top),
                    // Web 输入区覆盖视口底部，刻度只统计输入框上方的消息。
                    bottom: Math.min(
                        viewport.bottom,
                        clip.bottom,
                        composer?.getBoundingClientRect().top ?? clip.bottom,
                    ),
                },
            );

            setPosition((current) =>
                current.activeId === next.activeId &&
                current.visibleIds.join("\0") === next.visibleIds.join("\0")
                    ? current
                    : next,
            );
        };

        const schedule = () => {
            if (frame === undefined) frame = requestAnimationFrame(measure);
        };

        const resize = new ResizeObserver(schedule);
        resize.observe(content);
        resize.observe(root);
        if (outer) resize.observe(outer);
        if (composer) resize.observe(composer);

        const mutations = new MutationObserver(schedule);
        mutations.observe(root, { subtree: true, childList: true, characterData: true });

        // scroll 不冒泡；capture 可在 scroll box 晚挂载时仍收到事件。
        scrollHost.addEventListener("scroll", schedule, { passive: true, capture: true });
        window.addEventListener("scroll", schedule, { passive: true, capture: true });
        window.addEventListener("resize", schedule);
        root.addEventListener("transitionend", schedule);
        schedule();

        return () => {
            if (frame !== undefined) cancelAnimationFrame(frame);
            resize.disconnect();
            mutations.disconnect();
            scrollHost.removeEventListener("scroll", schedule, true);
            window.removeEventListener("scroll", schedule, true);
            window.removeEventListener("resize", schedule);
            root.removeEventListener("transitionend", schedule);
        };
    }, [identity, list]);

    const select = useCallback(
        (id: string) => {
            if (!entriesRef.current.some((entry) => entry.id === id)) return;

            const node = [
                ...(list.current?.nativeElement.querySelectorAll<HTMLElement>(
                    "[data-conversation-message-id]",
                ) ?? []),
            ].find((element) => element.dataset["conversationMessageId"] === id);

            // 跳转到历史轮次前先取消自动贴底，避免与 live 输出争抢滚动位置。
            followBottom.current = false;
            if (!node) jumpRef.current?.(id);
            else
                node.scrollIntoView({
                    block: "start",
                    behavior: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches
                        ? "auto"
                        : "smooth",
                });

            // 立即更新 activeId；measure 会在 scroll 结束后再次对齐。
            setPosition((current) => ({ ...current, activeId: id }));
        },
        [followBottom, list],
    );

    return { ...position, select };
}
