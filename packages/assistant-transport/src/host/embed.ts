import type { HttpClient } from "../client/http-client.js";

export function createEmbedClient(http: HttpClient) {
  return {
    createEmbedTicket(targetOrigin: string): Promise<{ ticket: string; expiresAt: string }> {
      return http.request("/embed/tickets", {
        method: "POST",
        body: JSON.stringify({ targetOrigin }),
      });
    },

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
