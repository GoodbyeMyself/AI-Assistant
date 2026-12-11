/**
 * 对话导航轨 UI：每条用户消息对应一个刻度，点击/键盘跳转到消息列表中的轮次。
 * 高亮与可见态由 `useConversationMap` 根据滚动视口计算；本组件不拉取摘要或改写消息。
 */

import { Tooltip } from "antd";
import { useEffect, useRef, type KeyboardEvent } from "react";
import type { ConversationMapEntry } from "./model.js";

/**
 * @param entries - 由 `conversationMapEntries` 从当前 messages 提取的轮次列表
 * @param activeId - 视口内「正在阅读」的用户轮次 id
 * @param visibleIds - 当前视口内可见的轮次 id，用于刻度样式
 * @param onSelect - 点击刻度时滚动到对应 `data-conversation-message-id`
 */
export function ConversationMap({
    entries,
    activeId,
    visibleIds,
    onSelect,
}: {
    entries: readonly ConversationMapEntry[];
    activeId: string | undefined;
    visibleIds: readonly string[];
    onSelect: (id: string) => void;
}) {
    const rail = useRef<HTMLDivElement>(null);

    // 活动刻度变化时，在竖向导航轨内滚动，避免高亮项被裁切。
    useEffect(() => {
        const container = rail.current;
        const current = container?.querySelector<HTMLButtonElement>('[aria-current="step"]');
        if (!container || !current) return;

        const viewport = container.getBoundingClientRect();
        const tick = current.getBoundingClientRect();

        if (tick.top < viewport.top) container.scrollTop -= viewport.top - tick.top;
        else if (tick.bottom > viewport.bottom)
            container.scrollTop += tick.bottom - viewport.bottom;
    }, [activeId]);

    if (entries.length === 0) return null;

    /** 方向键/Home/End 在刻度按钮间移动焦点；激活仍由 click 调用 onSelect。 */
    const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;

        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
        const index = buttons.findIndex((button) => button === document.activeElement);
        const target =
            event.key === "Home"
                ? 0
                : event.key === "End"
                  ? buttons.length - 1
                  : Math.max(
                        0,
                        Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)),
                    );

        event.preventDefault();
        buttons[target]?.focus();
    };

    return (
        <nav className="assistant-conversation-map" aria-label="对话导航" onKeyDown={onKeyDown}>
            <div ref={rail} className="assistant-conversation-map__rail">
                {entries.map((entry, index) => (
                    <Tooltip
                        key={entry.id}
                        placement="right"
                        arrow={false}
                        classNames={{
                            root: "assistant-conversation-map-popup",
                            container: "assistant-conversation-map-popup__body",
                        }}
                        trigger={["hover", "focus"]}
                        title={
                            <div className="assistant-conversation-map__preview">
                                <strong>{entry.title}</strong>
                                {entry.preview && <p>{entry.preview}</p>}
                            </div>
                        }
                    >
                        {/* preview 来自 entry 公开标题/正文摘录；data-visible 标记是否在主聊天视口内。 */}
                        <button
                            type="button"
                            className="assistant-conversation-map__turn"
                            aria-label={`跳转到第 ${index + 1} 轮：${entry.title}`}
                            aria-current={activeId === entry.id ? "step" : undefined}
                            data-visible={visibleIds.includes(entry.id) ? "true" : "false"}
                            onClick={() => onSelect(entry.id)}
                        >
                            <span className="assistant-conversation-map__tick" />
                        </button>
                    </Tooltip>
                ))}
            </div>
        </nav>
    );
}
