/**
 * 会话导航轨纯函数：从 ChatMessage 列表推导轮次条目与视口内高亮。
 * 只使用已在 UI 展示的正文/附件名，不调用模型或额外 API。
 */

import type { ChatMessage } from "../../state/types.js";

/** 导航轨一刻度；`id` 对应该轮用户消息的 message.id。 */
export interface ConversationMapEntry {
    id: string;
    title: string;
    preview: string;
}

/** 轮次在文档坐标中的垂直区间，由 `useConversationMap` 测量 DOM 得到。 */
export interface ConversationTurnBounds {
    id: string;
    top: number;
    bottom: number;
}

/** 去掉 Evidence 标记、压空白后按码点截断，供 Tooltip 与刻度标题使用。 */
function excerpt(value: string, maximum: number): string {
    const plain = value
        .replace(/\[\[evidence:[^\]\r\n]*\]\]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    const chars = Array.from(plain);
    return chars.length > maximum ? chars.slice(0, maximum).join("") + "…" : plain;
}

/**
 * 遍历 messages：每条 user 开新轮；其后 assistant 正文追加到该轮 preview。
 * 首条即为 assistant 且无对应 user 时忽略（不创建 orphan 刻度）。
 */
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
            if (entry) {
                // 预览省略仅用于 Markdown 排版的表格分隔行。
                const content = message.content.replace(
                    /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/gm,
                    "",
                );
                entry.preview = excerpt([entry.preview, content].filter(Boolean).join(" "), 240);
            }
        }
    }

    return entries;
}

/**
 * 根据轮次边界与聊天视口矩形，计算当前高亮轮次与可见轮次 id。
 */
export function conversationMapPosition(
    bounds: readonly ConversationTurnBounds[],
    viewport: { top: number; bottom: number },
) {
    if (viewport.bottom <= viewport.top)
        return { activeId: undefined as string | undefined, visibleIds: [] as string[] };

    const visible = bounds.filter(
        (turn) => turn.bottom > viewport.top && turn.top < viewport.bottom,
    );

    // 阅读线略低于视口顶（约一行高），比纯 top 对齐更符合「正在读哪一轮」。
    const readingLine = Math.min(viewport.bottom - 1, viewport.top + 48);
    const active =
        visible.find((turn) => turn.top <= readingLine && turn.bottom > readingLine) ?? visible[0];

    return { activeId: active?.id, visibleIds: visible.map((turn) => turn.id) };
}
