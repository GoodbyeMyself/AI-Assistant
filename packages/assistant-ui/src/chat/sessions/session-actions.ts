/** 会话重命名、删除与归档动作；状态和生命周期继续由工作区持有。 */
import type { ChatAgentPort, SessionDto } from "@assistant/assistant-transport";
import type { AgUiEvent } from "@assistant/contracts";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { ChatAction } from "../state/types.js";
import { mergeSessionItems } from "./session-items.js";

interface SessionActionOptions {
    transport: ChatAgentPort<AgUiEvent>;
    sessions: SessionDto[];
    activeSessionId: string | undefined;
    activeSessionRef: RefObject<string | undefined>;
    sessionTransportRef: RefObject<ChatAgentPort<AgUiEvent>>;
    removedSessionIds: RefObject<Set<string>>;
    sessionBusy: boolean;
    archiveBusy: boolean;
    archiveOpen: boolean;
    archiveLoading: boolean;
    setSessions: Dispatch<SetStateAction<SessionDto[]>>;
    setArchivedSessions: Dispatch<SetStateAction<SessionDto[]>>;
    setActiveSessionId: (id: string | undefined) => void;
    setArchiveBusy: (busy: boolean) => void;
    setRestoreError: (error: boolean) => void;
    setLoading: (loading: boolean) => void;
    setError: (error: string | undefined) => void;
    dispatch: (action: ChatAction) => void;
}

/** 按当前渲染创建会话操作，保留原有列表快照和共享 refs 的身份。 */
export function createSessionActions({
    transport,
    sessions,
    activeSessionId,
    activeSessionRef,
    sessionTransportRef,
    removedSessionIds,
    sessionBusy,
    archiveBusy,
    archiveOpen,
    archiveLoading,
    setSessions,
    setArchivedSessions,
    setActiveSessionId,
    setArchiveBusy,
    setRestoreError,
    setLoading,
    setError,
    dispatch,
}: SessionActionOptions) {
    /** 更新会话标题并同步本地列表项。 */
    const renameSession = async (sessionId: string, title: string) => {
        const updated = await transport.updateSession(sessionId, { title });
        setSessions((current) =>
            current.map((session) => (session.id === sessionId ? updated : session)),
        );
    };

    /** 删除会话；若删的是当前会话则清空消息并切到剩余首条。 */
    const deleteSession = async (sessionId: string) => {
        if (sessionBusy) throw new Error("Session execution is active.");
        await transport.deleteSession(sessionId);
        removedSessionIds.current.add(sessionId);
        const remaining = sessions.filter((session) => session.id !== sessionId);
        setSessions(remaining);
        if (sessionId === activeSessionId) {
            dispatch({ type: "reset", messages: [] });
            setActiveSessionId(remaining[0]?.id);
        }
    };

    /** 保存归档状态，再移动本地条目；失败时保留当前列表。 */
    const changeSessionArchive = async (sessionId: string, archived: boolean) => {
        if (sessionBusy || archiveBusy || (archiveOpen && archiveLoading)) return;
        setArchiveBusy(true);
        setRestoreError(false);
        setError(undefined);
        try {
            const updated = await transport.updateSession(sessionId, { archived });
            if (sessionTransportRef.current !== transport) return;

            if (archived) {
                // 阻止归档前发出的分页请求重新带回此会话。
                removedSessionIds.current.add(sessionId);
                setSessions((current) => current.filter((session) => session.id !== sessionId));
                setArchivedSessions((current) => [updated, ...current]);
                if (activeSessionRef.current === sessionId) {
                    dispatch({ type: "reset", messages: [] });
                    const next = sessions.find((session) => session.id !== sessionId);
                    setActiveSessionId(next?.id);
                    if (next === undefined) setLoading(false);
                }
            } else {
                removedSessionIds.current.delete(sessionId);
                setArchivedSessions((current) =>
                    current.filter((session) => session.id !== sessionId),
                );
                setSessions((current) =>
                    mergeSessionItems(current, [updated], true, removedSessionIds.current),
                );
            }
        } catch {
            if (sessionTransportRef.current === transport) {
                if (archived) setError("归档失败，请重试。");
                else setRestoreError(true);
            }
        } finally {
            setArchiveBusy(false);
        }
    };

    return { renameSession, deleteSession, changeSessionArchive };
}
