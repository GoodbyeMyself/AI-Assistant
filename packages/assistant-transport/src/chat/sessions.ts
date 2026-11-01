import type { SessionPageDto, SessionPageOptions } from "../types/resources.js";
import type { SessionDto, MessageListDto } from "../types/resources.js";

import type { HttpClient } from "../client/http-client.js";

export function createSessionsClient(http: HttpClient) {
  return {
    listSessions(): Promise<{ items: SessionDto[] }> {
      return http.request("/sessions");
    },

    listSessionPage(options: SessionPageOptions = {}): Promise<SessionPageDto> {
      const query = new URLSearchParams();
      if (options.limit !== undefined) query.set("limit", String(options.limit));
      if (options.before !== undefined) query.set("before", options.before);
      return http.request(`/sessions/page${query.size ? `?${query}` : ""}`);
    },

    createSession(input: {
      title?: string;
      modelId?: string;
      mode: "assistant" | "standalone";
    }): Promise<SessionDto> {
      return http.request("/sessions", { method: "POST", body: JSON.stringify(input) });
    },

    updateSession(
      id: string,
      input: { title?: string; archived?: boolean; modelId?: string },
    ): Promise<SessionDto> {
      return http.request(`/sessions/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      });
    },

    deleteSession(id: string): Promise<void> {
      return http.request(`/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
    },

    listMessages(sessionId: string): Promise<MessageListDto> {
      return http.request(`/sessions/${encodeURIComponent(sessionId)}/messages`);
    },
  };
}
