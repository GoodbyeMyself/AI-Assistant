/** 会话侧栏列表分页结果的合并与排序。 */

import type { SessionDto } from "@assistant/assistant-transport";

/**
 * 合并分页结果：保留本地仍选中的旧会话，且 preferIncoming 时以服务端标题为准。
 */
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
