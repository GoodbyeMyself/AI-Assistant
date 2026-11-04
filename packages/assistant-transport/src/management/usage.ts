/** 用量模块，负责 src/management 下的实现。 */

import type { TokenUsageQuery, TokenUsageReport } from "@assistant/contracts";

import type { ProtectionAuditQuery, ProtectionAuditRecord } from "../types/resources.js";

import type { HttpClient } from "../client/http-client.js";

/** 创建用量客户端。 */
export function createUsageClient(http: HttpClient) {
    return {
        /** 获取令牌用量。 */
        getTokenUsage(query: TokenUsageQuery = {}): Promise<TokenUsageReport> {
            const params = new URLSearchParams();
            for (const [key, value] of Object.entries(query))
                if (value !== undefined) params.set(key, String(value));
            return http.request("/usage/tokens?" + params.toString());
        },

        /** 获取防护审计。 */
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
