/** 会话分页异步操作，Shell 继续持有状态、请求代际及 transport 身份。 */
import type { ChatAgentPort, SessionDto } from "@assistant/assistant-transport";
import type { AgUiEvent } from "@assistant/contracts";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { mergeSessionItems } from "./session-items.js";

export interface SessionPageState {
    hasMore: boolean;
    loading: boolean;
    error?: string;
}

export interface SessionPageRequest {
    generation: number;
    loading: boolean;
    cursor: string | undefined;
    hasMore: boolean;
}

interface SessionPageOptions {
    transport: ChatAgentPort<AgUiEvent>;
    sessionTransportRef: RefObject<ChatAgentPort<AgUiEvent>>;
    sessionPageRequest: RefObject<SessionPageRequest>;
    removedSessionIds: RefObject<Set<string>>;
    setSessionPage: Dispatch<SetStateAction<SessionPageState>>;
    setSessions: Dispatch<SetStateAction<SessionDto[]>>;
}

/** 刷新首屏并按请求代际丢弃已失效响应，重置时更新分页游标。 */
export async function refreshSessionPage(
    {
        transport,
        sessionTransportRef,
        sessionPageRequest,
        removedSessionIds,
        setSessionPage,
        setSessions,
    }: SessionPageOptions,
    reset = false,
) {
    // transport 实例切换后丢弃进行中的分页请求，避免旧响应写回新连接。
    if (sessionTransportRef.current !== transport) return [];
    const request = sessionPageRequest.current;
    const generation = reset ? ++request.generation : request.generation;
    if (reset) {
        request.loading = false;
        request.cursor = undefined;
        request.hasMore = false;
        setSessionPage({ hasMore: false, loading: false });
        setSessions([]);
    }
    const result = await transport.listSessionPage({ limit: 20 });
    if (generation !== request.generation) return [];
    const items = result.items.filter(
        (item) => item.status === "active" && !removedSessionIds.current.has(item.id),
    );
    setSessions((current) =>
        mergeSessionItems(reset ? [] : current, items, true, removedSessionIds.current),
    );
    if (reset) {
        request.cursor = result.nextCursor;
        request.hasMore = result.hasMore;
        setSessionPage({ hasMore: result.hasMore, loading: false });
    }

    return items;
}

/** 追加下一页，避免并发读取同一游标，游标未前进时保留可重试错误。 */
export async function loadMoreSessionPages({
    transport,
    sessionTransportRef,
    sessionPageRequest,
    removedSessionIds,
    setSessionPage,
    setSessions,
}: SessionPageOptions) {
    if (sessionTransportRef.current !== transport) return;
    const request = sessionPageRequest.current;
    const before = request.cursor;
    if (request.loading || !request.hasMore || !before) return;
    const generation = request.generation;
    request.loading = true;
    setSessionPage({ hasMore: request.hasMore, loading: true });
    try {
        const result = await transport.listSessionPage({ limit: 10, before });
        if (generation !== request.generation) return;
        if (result.hasMore && (!result.nextCursor || result.nextCursor === before))
            throw new Error("Session cursor did not advance.");
        setSessions((current) =>
            mergeSessionItems(current, result.items, false, removedSessionIds.current),
        );
        request.cursor = result.nextCursor;
        request.hasMore = result.hasMore;
        setSessionPage({ hasMore: result.hasMore, loading: false });
    } catch {
        if (generation === request.generation)
            setSessionPage({
                hasMore: request.hasMore,
                loading: false,
                error: "会话加载失败，点击重试",
            });
    } finally {
        if (generation === request.generation) request.loading = false;
    }
}
