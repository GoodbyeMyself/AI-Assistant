/** Conversation映射模块，负责 messages/conversation-map 下的实现。 */

import { Tooltip } from "antd";
import { useEffect, useRef, type KeyboardEvent } from "react";
import type { ConversationMapEntry } from "./model.js";

/** Controlled navigation rail. The chat's existing runtime remains the sole source of messages. */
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

    /** 响应键Down。 */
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
                        trigger={["hover", "focus"]}
                        title={
                            <div className="assistant-conversation-map__preview">
                                <strong>{entry.title}</strong>
                                {entry.preview && <p>{entry.preview}</p>}
                            </div>
                        }
                    >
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
