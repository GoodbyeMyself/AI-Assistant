/** 解析连接认证配置并生成运行服务器描述。 */

import { ServiceError } from "../../shared/errors.js";
import type { McpAuthProfile, McpRegistryState } from "./connection-repository.js";
import type { HttpMcpServer } from "./http-management.js";

/** 为连接配置校验提供统一错误码。 */
export function invalidConnectionConfiguration(message: string) {
    return new ServiceError("MCP_CONFIGURATION_INVALID", message, 400);
}

/** 将存储的连接与 authProfile 合并为 HttpMcpServer（含 allowedHosts 与认证模式）。 */
export function resolveConnectionServer(
    config: HttpMcpServer,
    profileId: string,
    profiles: () => readonly McpAuthProfile[],
): HttpMcpServer {
    const url = new URL(config.endpoint);
    if (profileId === "managed-current-user") {
        // 本地连接沿用部署已信任的主机，端口和路径由连接配置决定。
        const localDemoHttp = profiles().some(
            (profile) => profile.localDemoHttp && new URL(profile.origin).hostname === url.hostname,
        );
        return {
            ...config,
            allowedHosts: [url.host],
            authentication: "current-user",
            localDemoHttp,
            requireWriteProof: true,
        };
    }
    if (profileId === "public" || profileId === "access-token") {
        if (url.protocol !== "https:")
            throw invalidConnectionConfiguration("公开连接必须使用 HTTPS。");
        return {
            serverId: config.serverId,
            ...(config.name ? { name: config.name } : {}),
            endpoint: config.endpoint,
            allowedHosts: [url.host],
            enabled: config.enabled,
            authentication: profileId === "access-token" ? "bearer" : "none",
            ...(profileId === "access-token" ? { bearerTokenEnv: "STORED_MCP_CREDENTIAL" } : {}),
            localDemoHttp: false,
            approvals: config.approvals,
            skillApproval: config.skillApproval ?? null,
        };
    }
    const profile = profiles().find((p) => p.id === profileId);
    if (!profile || url.origin !== profile.origin)
        throw invalidConnectionConfiguration("服务地址与批准的认证配置不匹配。");
    const { authentication, localDemoHttp, bearerTokenEnv, discoveryTokenEnv, requireWriteProof } =
        profile;
    return {
        serverId: config.serverId,
        ...(config.name ? { name: config.name } : {}),
        endpoint: config.endpoint,
        allowedHosts: [url.host],
        enabled: config.enabled,
        approvals: config.approvals,
        skillApproval: config.skillApproval ?? null,
        authentication,
        localDemoHttp,
        ...(bearerTokenEnv === undefined ? {} : { bearerTokenEnv }),
        ...(discoveryTokenEnv === undefined ? {} : { discoveryTokenEnv }),
        ...(requireWriteProof === undefined ? {} : { requireWriteProof }),
    };
}

/** 校验启用连接发布的工具名长度及全局唯一性。 */
export function validateApprovedToolNames(connections: McpRegistryState["connections"]) {
    const toolNames = new Set<string>();
    for (const entry of connections.filter((c) => c.config.enabled)) {
        for (const approval of entry.config.approvals) {
            const name = `mcp_${entry.config.serverId}_${approval.toolName}`.replaceAll(
                /[^a-zA-Z0-9_-]/g,
                "_",
            );
            if (name.length > 128 || toolNames.has(name))
                throw invalidConnectionConfiguration(
                    "工具标识过长或发生冲突，请调整连接标识或批准清单。",
                );
            toolNames.add(name);
        }
    }
}
