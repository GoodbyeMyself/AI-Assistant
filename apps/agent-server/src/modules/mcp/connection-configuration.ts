/** 解析连接认证配置并生成运行服务器描述。 */

import { ServiceError } from "../../shared/errors.js";
import type { McpAuthProfile } from "./connection-repository.js";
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
