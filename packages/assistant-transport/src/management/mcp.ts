/** 平台与 personal 作用域下的 MCP 连接治理 REST 客户端。 */

import type {
    McpConfigurationDto,
    McpConnectionInput,
    McpDiscoveryDto,
    McpSkillDiscoveryDto,
} from "@assistant/contracts";

import type { HttpClient } from "../client/http-client.js";

type JsonObject = Record<string, unknown>;

/**
 * 创建 MCP 治理 API 门面。
 * scope 为 personal 时，连接 CRUD/审批路由前缀为 /mcp/personal/connections。
 */
export function createMcpClient(http: HttpClient, scope: "platform" | "personal" = "platform") {
    const base = scope === "personal" ? "/mcp/personal/connections" : "/mcp/connections";

    return {
        /** 列出平台已登记 MCP Server（与 scope 无关的全局目录）。 */
        listMcpServers(): Promise<{ items: JsonObject[] }> {
            return http.request("/mcp/servers");
        },

        /** 读取当前 scope 下的连接配置与审批快照。 */
        getMcpConfiguration(): Promise<McpConfigurationDto> {
            return http.request(base);
        },

        /**
         * 新建或更新连接。
         * edit 为 true 时对 serverId 发 PUT，否则 POST 到 base 集合路径。
         */
        saveMcpConnection(input: McpConnectionInput, edit = false): Promise<McpConfigurationDto> {
            return http.request(`${base}${edit ? `/${encodeURIComponent(input.serverId)}` : ""}`, {
                method: edit ? "PUT" : "POST",
                body: JSON.stringify(input),
            });
        },

        /** 对指定 revision 探测连接并返回 Tool discovery。 */
        testMcpConnection(serverId: string, revision: number): Promise<McpDiscoveryDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}/test`, {
                method: "POST",
                body: JSON.stringify({ revision }),
            });
        },

        /** 对指定 revision 探测 Skill discovery。 */
        testMcpSkills(serverId: string, revision: number): Promise<McpSkillDiscoveryDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}/skills-test`, {
                method: "POST",
                body: JSON.stringify({ revision }),
            });
        },

        /** 批准一次 discovery 中的 Skill 子集。 */
        approveMcpSkills(
            serverId: string,
            revision: number,
            discoveryId: string,
            skillNames: string[],
        ): Promise<McpConfigurationDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}/skills-approval`, {
                method: "POST",
                body: JSON.stringify({ revision, discoveryId, skillNames }),
            });
        },

        /** 撤销该 revision 下已批准的 Skill。 */
        revokeMcpSkills(
            serverId: string,
            revision: number,
            skillName?: string,
            discoveryId?: string,
        ): Promise<McpConfigurationDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}/skills-approval`, {
                method: "DELETE",
                body: JSON.stringify({ revision, skillName, discoveryId }),
            });
        },

        /** 批准一次 discovery 中的 Tool 子集。 */
        approveMcpTools(
            serverId: string,
            revision: number,
            discoveryId: string,
            toolNames: string[],
            append?: true,
        ): Promise<McpConfigurationDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}/approval`, {
                method: "POST",
                body: JSON.stringify({ revision, discoveryId, toolNames, append }),
            });
        },

        /** 撤销单个已批准工具。 */
        revokeMcpTool(
            serverId: string,
            revision: number,
            toolName: string,
        ): Promise<McpConfigurationDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}/approval`, {
                method: "DELETE",
                body: JSON.stringify({ revision, toolName }),
            });
        },

        /** 切换连接启用状态；revision 用于乐观并发控制。 */
        setMcpConnectionEnabled(
            serverId: string,
            revision: number,
            enabled: boolean,
        ): Promise<McpConfigurationDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}/state`, {
                method: "POST",
                body: JSON.stringify({ revision, enabled }),
            });
        },

        /** 删除连接；请求体携带 revision 与服务端配置版本对齐。 */
        removeMcpConnection(serverId: string, revision: number): Promise<McpConfigurationDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}`, {
                method: "DELETE",
                body: JSON.stringify({ revision }),
            });
        },

        /** 列出当前主体可见的已批准 Tool（全局目录）。 */
        listMcpTools(): Promise<{ items: JsonObject[] }> {
            return http.request("/mcp/tools");
        },

        /** 列出平台扩展点注册信息。 */
        listPlatformExtensions(): Promise<{ items: JsonObject[] }> {
            return http.request("/platform/extensions");
        },
    };
}
