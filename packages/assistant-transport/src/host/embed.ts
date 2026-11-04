/** 嵌入模块，负责 src/host 下的实现。 */

import type { HttpClient } from "../client/http-client.js";

/** 创建嵌入客户端。 */
export function createEmbedClient(http: HttpClient) {
    return {
        /** 创建嵌入票据。 */
        createEmbedTicket(targetOrigin: string): Promise<{ ticket: string; expiresAt: string }> {
            return http.request("/embed/tickets", {
                method: "POST",
                body: JSON.stringify({ targetOrigin }),
            });
        },

        /** 提供exchange嵌入票据。 */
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
