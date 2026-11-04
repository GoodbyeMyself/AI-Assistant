/** 会话列表项模块，负责 chat/sessions 下的实现。 */

import type { SessionDto } from "@assistant/assistant-transport";

/** Merge pages without losing a selected older session or overwriting a local rename. */
export function mergeSessionItems(
    current: readonly SessionDto[],
    incoming: readonly SessionDto[],
    preferIncoming: boolean,
    removed: ReadonlySet<string>,
): SessionDto[] {
    const records = new Map<string, SessionDto>();
    for (const item of preferIncoming ? [...current, ...incoming] : [...incoming, ...current]) {
        if (item.status === "active" && !removed.has(item.id)) records.set(item.id, item);
    }
    return [...records.values()].sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id),
    );
}
