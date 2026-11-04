/** 会话模块，负责 src/chat 下的实现。 */

import type { SessionPageDto, SessionPageOptions } from "../types/resources.js";
import type { SessionDto, MessageListDto } from "../types/resources.js";

import type { HttpClient } from "../client/http-client.js";

/** 创建会话客户端。 */
export function createSessionsClient(http: HttpClient) {
    return {
        /** 列出会话。 */
        listSessions(): Promise<{ items: SessionDto[] }> {
            return http.request("/sessions");
        },

        /** 列出会话分页。 */
        listSessionPage(options: SessionPageOptions = {}): Promise<SessionPageDto> {
            const query = new URLSearchParams();
            if (options.limit !== undefined) query.set("limit", String(options.limit));
            if (options.before !== undefined) query.set("before", options.before);
            return http.request(`/sessions/page${query.size ? `?${query}` : ""}`);
        },

        /** 创建会话。 */
        createSession(input: {
            title?: string;
            modelId?: string;
            mode: "assistant" | "standalone";
        }): Promise<SessionDto> {
            return http.request("/sessions", { method: "POST", body: JSON.stringify(input) });
        },

        /** 更新会话。 */
        updateSession(
            id: string,
            input: { title?: string; archived?: boolean; modelId?: string },
        ): Promise<SessionDto> {
            return http.request(`/sessions/${encodeURIComponent(id)}`, {
                method: "PATCH",
                body: JSON.stringify(input),
            });
        },

        /** 删除会话。 */
        deleteSession(id: string): Promise<void> {
            return http.request(`/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
        },

        /** 列出消息。 */
        listMessages(sessionId: string): Promise<MessageListDto> {
            return http.request(`/sessions/${encodeURIComponent(sessionId)}/messages`);
        },
    };
}
