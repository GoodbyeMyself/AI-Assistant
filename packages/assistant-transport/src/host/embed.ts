/** iframe 嵌入场景的票据签发与兑换；兑换端点使用 ticket 而非 Bearer。 */

import type { HttpClient } from "../client/http-client.js";

/** 创建绑定 HttpClient 的 embed API 门面。 */
export function createEmbedClient(http: HttpClient) {
    return {
        createEmbedTicket(targetOrigin: string): Promise<{ ticket: string; expiresAt: string }> {
            return http.request("/embed/tickets", {
                method: "POST",
                body: JSON.stringify({ targetOrigin }),
            });
        },

        /**
         * 子页面用短期 ticket 换取 accessCredential。
         * 不经 HttpClient.request，避免携带宿主 Bearer 且允许服务端校验 Origin。
         */
        async exchangeEmbedTicket(
            ticket: string,
            origin?: string,
        ): Promise<{ accessCredential: string; expiresIn: number }> {
            const response = await http.fetch(`${http.baseUrl}/embed/exchange`, {
                method: "POST",
                headers: {
                    accept: "application/json",
                    "content-type": "application/json",
                    ...(origin === undefined ? {} : { origin }),
                },
                body: JSON.stringify({ ticket }),
            });

            if (!response.ok) await http.throwResponse(response);

            return (await response.json()) as { accessCredential: string; expiresIn: number };
        },
    };
}
