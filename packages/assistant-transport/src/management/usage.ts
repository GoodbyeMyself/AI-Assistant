import type { TokenUsageQuery, TokenUsageReport } from "@assistant/contracts";

import type { ProtectionAuditQuery, ProtectionAuditRecord } from "../types/resources.js";

import type { HttpClient } from "../client/http-client.js";

export function createUsageClient(http: HttpClient) {
  return {
    getTokenUsage(query: TokenUsageQuery = {}): Promise<TokenUsageReport> {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query))
        if (value !== undefined) params.set(key, String(value));
      return http.request("/usage/tokens?" + params.toString());
    },

    getProtectionAudit(
      query: ProtectionAuditQuery = {},
    ): Promise<{ items: ProtectionAuditRecord[]; nextCursor?: string }> {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query))
        if (value !== undefined) params.set(key, String(value));
      return http.request("/mcp/protection-audit?" + params.toString());
    },
  };
}
