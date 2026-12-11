/** Token 用量与 MCP 防护审计查询。 */

import type { TokenUsageQuery, TokenUsageReport } from "@assistant/contracts";

import type {
    ProtectionAuditQuery,
    ProtectionAuditRecord,
    ProtectionAuditSource,
} from "../types/resources.js";

import type { HttpClient } from "../client/http-client.js";

/** 创建绑定 HttpClient 的用量与审计 API 门面。 */
export function createUsageClient(http: HttpClient) {
    return {
        /**
         * 查询 Token 用量报表。
         * query 中值为 undefined 的字段不写入 URL，避免无效筛选参数。
         */
        getTokenUsage(query: TokenUsageQuery = {}): Promise<TokenUsageReport> {
            const params = new URLSearchParams();

            for (const [key, value] of Object.entries(query)) {
                if (value !== undefined) params.set(key, String(value));
            }

            return http.request("/usage/tokens?" + params.toString());
        },

        /** 从平台库读取来源和同步状态。 */
        getProtectionAuditSources(): Promise<{ items: ProtectionAuditSource[] }> {
            return http.request("/mcp/protection-audit/sources");
        },

        /** 请求后台重试指定来源。 */
        retryProtectionAuditSource(serverId: string): Promise<{ accepted: true }> {
            return http.request(
                `/mcp/protection-audit/sources/${encodeURIComponent(serverId)}/retry`,
                {
                    method: "POST",
                },
            );
        },

        /**
         * 分页查询 MCP Tool 调用防护审计（脱敏/拦截记录）。
         * 返回 items 与可选 nextCursor；权限范围由服务端按 Bearer 主体过滤。
         */
        getProtectionAudit(
            query: ProtectionAuditQuery = {},
        ): Promise<{ items: ProtectionAuditRecord[]; nextCursor?: string; total?: number }> {
            const params = new URLSearchParams();

            for (const [key, value] of Object.entries(query)) {
                if (value !== undefined) params.set(key, String(value));
            }

            return http.request("/mcp/protection-audit?" + params.toString());
        },
    };
}
