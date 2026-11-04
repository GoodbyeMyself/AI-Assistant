/** MCP模块，负责 src/management 下的实现。 */

import type {
    McpConfigurationDto,
    McpConnectionInput,
    McpDiscoveryDto,
    McpSkillDiscoveryDto,
} from "@assistant/contracts";

import type { HttpClient } from "../client/http-client.js";

type JsonObject = Record<string, unknown>;

/** 创建MCP客户端。 */
export function createMcpClient(http: HttpClient, scope: "platform" | "personal" = "platform") {
    const base = scope === "personal" ? "/mcp/personal/connections" : "/mcp/connections";
    return {
        /** 列出MCPServers。 */
        listMcpServers(): Promise<{ items: JsonObject[] }> {
            return http.request("/mcp/servers");
        },

        /** 获取MCP配置。 */
        getMcpConfiguration(): Promise<McpConfigurationDto> {
            return http.request(base);
        },

        /** 保存MCP连接。 */
        saveMcpConnection(input: McpConnectionInput, edit = false): Promise<McpConfigurationDto> {
            return http.request(`${base}${edit ? `/${encodeURIComponent(input.serverId)}` : ""}`, {
                method: edit ? "PUT" : "POST",
                body: JSON.stringify(input),
            });
        },

        /** 验证MCP连接。 */
        testMcpConnection(serverId: string, revision: number): Promise<McpDiscoveryDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}/test`, {
                method: "POST",
                body: JSON.stringify({ revision }),
            });
        },

        /** 验证MCP技能。 */
        testMcpSkills(serverId: string, revision: number): Promise<McpSkillDiscoveryDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}/skills-test`, {
                method: "POST",
                body: JSON.stringify({ revision }),
            });
        },

        /** 批准MCP技能。 */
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

        /** 提供revokeMCP技能。 */
        revokeMcpSkills(serverId: string, revision: number): Promise<McpConfigurationDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}/skills-approval`, {
                method: "DELETE",
                body: JSON.stringify({ revision }),
            });
        },

        /** 批准MCP工具。 */
        approveMcpTools(
            serverId: string,
            revision: number,
            discoveryId: string,
            toolNames: string[],
        ): Promise<McpConfigurationDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}/approval`, {
                method: "POST",
                body: JSON.stringify({ revision, discoveryId, toolNames }),
            });
        },

        /** 设置MCP连接启用。 */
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

        /** 移除MCP连接。 */
        removeMcpConnection(serverId: string, revision: number): Promise<McpConfigurationDto> {
            return http.request(`${base}/${encodeURIComponent(serverId)}`, {
                method: "DELETE",
                body: JSON.stringify({ revision }),
            });
        },

        /** 列出MCP工具。 */
        listMcpTools(): Promise<{ items: JsonObject[] }> {
            return http.request("/mcp/tools");
        },

        /** 列出平台扩展。 */
        listPlatformExtensions(): Promise<{ items: JsonObject[] }> {
            return http.request("/platform/extensions");
        },
    };
}
