/** useconversation映射模块，负责 messages/conversation-map 下的实现。 */

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { conversationMapPosition, type ConversationMapEntry } from "./model.js";

interface MessageListHandle {
    nativeElement: HTMLElement;
    scrollBoxNativeElement?: HTMLElement;
}

/** 管理Conversation映射。 */
export function useConversationMap(
    entries: readonly ConversationMapEntry[],
    list: RefObject<MessageListHandle | null>,
    followBottom: RefObject<boolean>,
) {
    const entriesRef = useRef(entries);
    entriesRef.current = entries;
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

        // Bubble.List attaches its scroll-box ref after the initial layout effect.
        const scrollBox = () =>
            root.querySelector<HTMLElement>(".ant-bubble-list-scroll-box") ?? root;
        const outer = root.closest<HTMLElement>(".assistant-chat-scroll");
        const content = root.querySelector<HTMLElement>(".ant-bubble-list-scroll-content") ?? root;
        const scrollHost = outer ?? root;
        let frame: number | undefined;

        /** 测量当前状态。 */
        const measure = () => {
            frame = undefined;
            const viewport = scrollBox().getBoundingClientRect();
            const clip = outer?.getBoundingClientRect() ?? viewport;
            const nodes = new Map(
                [...root.querySelectorAll<HTMLElement>("[data-conversation-message-id]")].map(
                    (node) => [node.dataset["conversationMessageId"], node],
                ),
            );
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
                    bottom: Math.min(viewport.bottom, clip.bottom),
                },
            );
            setPosition((current) =>
                current.activeId === next.activeId &&
                current.visibleIds.join("\0") === next.visibleIds.join("\0")
                    ? current
                    : next,
            );
        };

        /** 提供schedule。 */
        const schedule = () => {
            if (frame === undefined) frame = requestAnimationFrame(measure);
        };
        const resize = new ResizeObserver(schedule);
        resize.observe(content);
        resize.observe(root);
        if (outer) resize.observe(outer);
        const mutations = new MutationObserver(schedule);
        mutations.observe(root, { subtree: true, childList: true, characterData: true });
        // Scroll does not bubble; capture also handles a scroll box mounted/replaced later.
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
            if (!node) return;
            // Cancel a queued live-output pin before moving to an older turn.
            followBottom.current = false;
            node.scrollIntoView({
                block: "start",
                behavior: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches
                    ? "auto"
                    : "smooth",
            });
            setPosition((current) => ({ ...current, activeId: id }));
        },
        [followBottom, list],
    );
    return { ...position, select };
}
