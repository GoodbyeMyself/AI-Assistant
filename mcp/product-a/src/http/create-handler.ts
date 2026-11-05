/** 基于 MCP SDK 的 Streamable HTTP handler 工厂（每请求独立 McpServer）。 */

import {
    createMcpHandler,
    hostHeaderValidationResponse,
    localhostAllowedHostnames,
} from "@modelcontextprotocol/server";

import { createProductAMcpServer, loadProductAConfiguration } from "../server.js";

/**
 * Streamable HTTP（2026-07-28）入口：每请求一个 `McpServer` 实例。
 * 认证由外层 Node 服务提取 Bearer 后通过 `handler.fetch(..., { authInfo })` 传入。
 */
export function createProductAMcpHttpHandler(allowedHostnames = localhostAllowedHostnames()) {
    const configuration = loadProductAConfiguration();
    const handler = createMcpHandler(() => createProductAMcpServer(configuration), {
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

            return handler.fetch(request, authInfo === undefined ? undefined : { authInfo });
        },

        close: () => handler.close(),
    };
}
