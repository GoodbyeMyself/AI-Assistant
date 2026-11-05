/** create-handler 模块；所属目录：mcp/product-a/src/http。 */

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

        /** 请求当前状态。 */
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
