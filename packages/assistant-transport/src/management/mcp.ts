import type {
  McpConfigurationDto,
  McpConnectionInput,
  McpDiscoveryDto,
  McpSkillDiscoveryDto,
} from "@assistant/contracts";

import type { HttpClient } from "../client/http-client.js";

type JsonObject = Record<string, unknown>;

export function createMcpClient(http: HttpClient) {
  return {
    listMcpServers(): Promise<{ items: JsonObject[] }> {
      return http.request("/mcp/servers");
    },

    getMcpConfiguration(): Promise<McpConfigurationDto> {
      return http.request("/mcp/connections");
    },

    saveMcpConnection(input: McpConnectionInput, edit = false): Promise<McpConfigurationDto> {
      return http.request(
        `/mcp/connections${edit ? `/${encodeURIComponent(input.serverId)}` : ""}`,
        { method: edit ? "PUT" : "POST", body: JSON.stringify(input) },
      );
    },

    testMcpConnection(serverId: string, revision: number): Promise<McpDiscoveryDto> {
      return http.request(`/mcp/connections/${encodeURIComponent(serverId)}/test`, {
        method: "POST",
        body: JSON.stringify({ revision }),
      });
    },

    testMcpSkills(serverId: string, revision: number): Promise<McpSkillDiscoveryDto> {
      return http.request(`/mcp/connections/${encodeURIComponent(serverId)}/skills-test`, {
        method: "POST",
        body: JSON.stringify({ revision }),
      });
    },
    approveMcpSkills(
      serverId: string,
      revision: number,
      discoveryId: string,
      skillNames: string[],
    ): Promise<McpConfigurationDto> {
      return http.request(`/mcp/connections/${encodeURIComponent(serverId)}/skills-approval`, {
        method: "POST",
        body: JSON.stringify({ revision, discoveryId, skillNames }),
      });
    },
    revokeMcpSkills(serverId: string, revision: number): Promise<McpConfigurationDto> {
      return http.request(`/mcp/connections/${encodeURIComponent(serverId)}/skills-approval`, {
        method: "DELETE",
        body: JSON.stringify({ revision }),
      });
    },

    approveMcpTools(
      serverId: string,
      revision: number,
      discoveryId: string,
      toolNames: string[],
    ): Promise<McpConfigurationDto> {
      return http.request(`/mcp/connections/${encodeURIComponent(serverId)}/approval`, {
        method: "POST",
        body: JSON.stringify({ revision, discoveryId, toolNames }),
      });
    },

    setMcpConnectionEnabled(
      serverId: string,
      revision: number,
      enabled: boolean,
    ): Promise<McpConfigurationDto> {
      return http.request(`/mcp/connections/${encodeURIComponent(serverId)}/state`, {
        method: "POST",
        body: JSON.stringify({ revision, enabled }),
      });
    },

    removeMcpConnection(serverId: string, revision: number): Promise<McpConfigurationDto> {
      return http.request(`/mcp/connections/${encodeURIComponent(serverId)}`, {
        method: "DELETE",
        body: JSON.stringify({ revision }),
      });
    },

    listMcpTools(): Promise<{ items: JsonObject[] }> {
      return http.request("/mcp/tools");
    },

    listPlatformExtensions(): Promise<{ items: JsonObject[] }> {
      return http.request("/platform/extensions");
    },
  };
}
