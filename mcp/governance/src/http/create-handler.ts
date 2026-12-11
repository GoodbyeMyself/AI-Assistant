/** 基于 MCP SDK 的 Streamable HTTP handler 工厂（每请求独立 McpServer）。 */

import {
    createMcpHandler,
    hostHeaderValidationResponse,
    localhostAllowedHostnames,
} from "@modelcontextprotocol/server";

import { createGovernanceMcpServer, loadGovernanceConfiguration } from "../server.js";
import { SKILL_CATALOG_URI } from "../skills/load.js";
import { discoveryRequestAllowed } from "./discovery-auth.js";
import { businessRequestAllowed } from "./business-request.js";

/**
 * Streamable HTTP（2026-07-28）入口：每请求一个 `McpServer` 实例。
 * 认证由外层 Node 服务提取 Bearer 后通过 `handler.fetch(..., { authInfo })` 传入。
 */
export function createGovernanceMcpHttpHandler(allowedHostnames = localhostAllowedHostnames()) {
    const configuration = loadGovernanceConfiguration();
    const discoveryResources = new Set([
        SKILL_CATALOG_URI,
        ...configuration.skills.files.map((file) => file.uri),
    ]);
    const handler = createMcpHandler(() => createGovernanceMcpServer(configuration), {
        legacy: "stateless",
    });

    return {
        handler,

        /** 校验 Host 头后委托 SDK handler，并透传 authInfo。 */
        async fetch(request: Request, authInfo?: import("@modelcontextprotocol/server").AuthInfo) {
            const hostRejected = hostHeaderValidationResponse(request, allowedHostnames);
            if (hostRejected !== undefined) {
                return hostRejected;
            }

            // 发现身份只读启动时批准的静态元数据，不能借助 MCP 方法访问业务。
            if (
                authInfo?.extra?.["purpose"] === "discovery" &&
                !(await discoveryRequestAllowed(request, discoveryResources))
            ) {
                return Response.json(
                    { error: "Discovery credentials cannot access this method or resource." },
                    { status: 403, headers: { "cache-control": "no-store" } },
                );
            }

            // 非发现请求必须已经通过业务内省；未知用途和缺失身份不能读取元数据。
            if (authInfo?.extra?.["purpose"] !== "discovery") {
                if (
                    authInfo?.extra?.["purpose"] !== "tool" ||
                    authInfo.extra["businessAuthenticated"] !== true
                ) {
                    return Response.json(
                        { error: "Authenticated business context required." },
                        { status: 401, headers: { "cache-control": "no-store" } },
                    );
                }
                if (!(await businessRequestAllowed(request))) {
                    return Response.json(
                        { error: "Business credentials cannot access this method or resource." },
                        { status: 403, headers: { "cache-control": "no-store" } },
                    );
                }
            }

            return handler.fetch(request, authInfo === undefined ? undefined : { authInfo });
        },

        close: () => handler.close(),
    };
}
