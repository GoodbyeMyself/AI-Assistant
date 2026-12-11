/** 会话与消息的 REST 客户端。 */

import type { ContextUsageDto } from "@assistant/contracts";
import type { SessionPageDto, SessionPageOptions } from "../types/resources.js";
import type { SessionDto, MessageListDto } from "../types/resources.js";

import type { HttpClient } from "../client/http-client.js";

/** 创建绑定 HttpClient 的会话 API 门面。 */
export function createSessionsClient(http: HttpClient) {
    return {
        /** 列出当前 Bearer 主体下的会话摘要（非分页全量）。 */
        listSessions(): Promise<{ items: SessionDto[] }> {
            return http.request("/sessions");
        },

        /**
         * 游标分页列出会话。
         * 仅当 limit 或 before 存在时才附加查询串，避免空 `?`。
         */
        listSessionPage(options: SessionPageOptions = {}): Promise<SessionPageDto> {
            const query = new URLSearchParams();

            if (options.limit !== undefined) query.set("limit", String(options.limit));
            if (options.before !== undefined) query.set("before", options.before);

            return http.request(`/sessions/page${query.size ? `?${query}` : ""}`);
        },

        /** 创建会话；mode 区分嵌入助手与独立 Shell。 */
        createSession(input: {
            title?: string;
            modelId?: string;
            mode: "assistant" | "standalone";
        }): Promise<SessionDto> {
            return http.request("/sessions", { method: "POST", body: JSON.stringify(input) });
        },

        /** 部分更新标题、归档标记或默认模型。 */
        updateSession(
            id: string,
            input: { title?: string; archived?: boolean; modelId?: string },
        ): Promise<SessionDto> {
            return http.request(`/sessions/${encodeURIComponent(id)}`, {
                method: "PATCH",
                body: JSON.stringify(input),
            });
        },

        /** 删除指定会话；路径 id 经 URL 编码。 */
        deleteSession(id: string): Promise<void> {
            return http.request(`/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
        },

        contextUsage(sessionId: string): Promise<ContextUsageDto> {
            return http.request(`/sessions/${encodeURIComponent(sessionId)}/context-usage`);
        },

        /** 加载会话消息及 pendingInterrupts（若有）。 */
        listMessages(sessionId: string, options?: SessionPageOptions): Promise<MessageListDto> {
            const query = new URLSearchParams();
            if (options) query.set("limit", String(options.limit ?? 20));
            if (options?.before !== undefined) query.set("before", options.before);
            return http.request(
                `/sessions/${encodeURIComponent(sessionId)}/messages${query.size ? `?${query}` : ""}`,
            );
        },
    };
}
