/** 模型模块，负责 messages/conversation-map 下的实现。 */

import type { ChatMessage } from "../../state/types.js";

export interface ConversationMapEntry {
    id: string;
    title: string;
    preview: string;
}
export interface ConversationTurnBounds {
    id: string;
    top: number;
    bottom: number;
}

/** 提供excerpt。 */
function excerpt(value: string, maximum: number): string {
    const plain = value
        .replace(/\[\[evidence:[^\]\r\n]*\]\]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    const chars = Array.from(plain);
    return chars.length > maximum ? chars.slice(0, maximum).join("") + "…" : plain;
}

/** Uses only already visible public messages; no model summaries, tool args or extra requests. */
export function conversationMapEntries(messages: readonly ChatMessage[]): ConversationMapEntry[] {
    const entries: ConversationMapEntry[] = [];
    for (const message of messages) {
        if (message.role === "user") {
            const title =
                excerpt(message.content, 90) ||
                excerpt(message.attachments?.map((file) => file.name).join("、") ?? "", 90) ||
                "附件消息";
            entries.push({ id: message.id, title, preview: "" });
        } else {
            const entry = entries.at(-1);
            if (entry)
                entry.preview = excerpt(
                    [entry.preview, message.content].filter(Boolean).join(" "),
                    240,
                );
        }
    }
    return entries;
}

/** 提供conversation映射Position。 */
export function conversationMapPosition(
    bounds: readonly ConversationTurnBounds[],
    viewport: { top: number; bottom: number },
) {
    if (viewport.bottom <= viewport.top)
        return { activeId: undefined as string | undefined, visibleIds: [] as string[] };
    const visible = bounds.filter(
        (turn) => turn.bottom > viewport.top && turn.top < viewport.bottom,
    );
    const readingLine = Math.min(viewport.bottom - 1, viewport.top + 48);
    const active =
        visible.find((turn) => turn.top <= readingLine && turn.bottom > readingLine) ?? visible[0];
    return { activeId: active?.id, visibleIds: visible.map((turn) => turn.id) };
}
