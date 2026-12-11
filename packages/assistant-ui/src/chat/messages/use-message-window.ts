/** 为 Ant Design X 气泡保留滚动空间，仅挂载可视区附近的消息。 */
import type { Bubble } from "@ant-design/x";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { useCallback, useLayoutEffect, useState, type ComponentRef, type RefObject } from "react";
import type { ChatMessage } from "../state/types.js";

/** 以稳定消息 ID 缓存实测高度，旧页插入时由虚拟列表保留阅读锚点。 */
export function useMessageWindow(
    list: RefObject<ComponentRef<typeof Bubble.List> | null>,
    messages: readonly ChatMessage[],
    hasOlder: boolean,
) {
    const [layout, setLayout] = useState<{ scroller: HTMLElement; margin: number }>();
    const eligible = hasOlder || messages.length >= 40;
    const hasMessages = messages.length > 0;
    useLayoutEffect(() => {
        const root = list.current?.nativeElement;
        const content = root?.querySelector<HTMLElement>(".ant-bubble-list-scroll-content");
        const inner = root?.querySelector<HTMLElement>(".ant-bubble-list-scroll-box");
        if (!root || !content || !inner) return;

        const outer = root.closest<HTMLElement>(".assistant-chat-scroll");
        const scroller = root.closest(".assistant-chat-body--full-scroll") && outer ? outer : inner;
        const measureMargin = () => {
            const margin = Math.round(
                content.getBoundingClientRect().top -
                    scroller.getBoundingClientRect().top +
                    scroller.scrollTop -
                    scroller.clientTop,
            );
            setLayout((current) =>
                current?.scroller === scroller && current.margin === margin
                    ? current
                    : { scroller, margin },
            );
        };
        measureMargin();
        const resize = new ResizeObserver(measureMargin);
        resize.observe(root);
        resize.observe(content);
        resize.observe(scroller);
        return () => resize.disconnect();
    }, [hasMessages, hasOlder, list]);

    const enabled = eligible && layout !== undefined;
    const margin = layout?.margin ?? 0;
    const getItemKey = useCallback((index: number) => messages[index]!.id, [messages]);
    const rangeExtractor = useCallback(
        (range: Range) => {
            const visible = new Set(defaultRangeExtractor(range));
            // 流式输出与未处理审批保留组件实例，避免重放动画或丢失表单草稿。
            messages.forEach((message, index) => {
                if (
                    message.status === "loading" ||
                    message.approvals.some(
                        (approval) =>
                            approval.status === "pending" || approval.status === "submitting",
                    )
                )
                    visible.add(index);
            });
            return [...visible].sort((a, b) => a - b);
        },
        [messages],
    );
    const virtualizer = useVirtualizer<HTMLElement, HTMLElement>({
        count: messages.length,
        enabled,
        getScrollElement: () => layout?.scroller ?? null,
        getItemKey,
        estimateSize: (index) => (messages[index]?.role === "user" ? 72 : 180),
        overscan: 5,
        rangeExtractor,
        scrollMargin: margin,
        anchorTo: "end",
    });
    const items = virtualizer.getVirtualItems();
    const first = items[0];
    const last = items.at(-1);
    const active = enabled && first !== undefined && last !== undefined;

    useLayoutEffect(() => {
        if (!active) return;
        const nodes =
            list.current?.nativeElement.querySelectorAll<HTMLElement>(".ant-bubble[data-index]");
        nodes?.forEach(virtualizer.measureElement);
    }, [active, items, list, virtualizer]);

    return {
        active,
        rows: active
            ? items.map((item, row) => ({
                  message: messages[item.index]!,
                  index: item.index,
                  gapBefore: row > 0 ? Math.max(0, item.start - items[row - 1]!.end) : 0,
              }))
            : messages.map((message, index) => ({ message, index, gapBefore: 0 })),
        paddingBefore: active ? Math.max(0, first.start - margin) : 0,
        paddingAfter: active ? Math.max(0, virtualizer.getTotalSize() - last.end + margin) : 0,
        jumpTo: (id: string) => {
            const index = messages.findIndex((message) => message.id === id);
            if (active && index >= 0) virtualizer.scrollToIndex(index, { align: "start" });
        },
    };
}
