/** 独立管理发现身份及静态元数据请求边界，不授予业务调用权限。 */

import { createHash, timingSafeEqual } from "node:crypto";
import type { AuthInfo } from "@modelcontextprotocol/server";

/** 校验此部署专用的发现凭证，不复用业务 Token 或演示委托密钥。 */
export function authenticateDiscoveryToken(token: string): AuthInfo | undefined {
    const expected = process.env["GOVERNANCE_MCP_DISCOVERY_TOKEN"];
    if (!expected || expected.length < 32 || expected.length > 8192 || /[\s]/.test(expected)) {
        return undefined;
    }
    if (!token || token.length > 8192) return undefined;

    const digest = (value: string) => createHash("sha256").update(value).digest();
    if (!timingSafeEqual(digest(token), digest(expected))) return undefined;
    return {
        token,
        clientId: "platform-discovery",
        scopes: ["discovery"],
        extra: { purpose: "discovery" },
    };
}

/** 在 SDK 分派前限制发现请求，避免以后新增 Tool 或 Resource 意外扩大权限。 */
export async function discoveryRequestAllowed(
    request: Request,
    resourceUris: ReadonlySet<string>,
): Promise<boolean> {
    if (request.method !== "POST") return false;
    try {
        const raw: unknown = await request.clone().json();
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
        const message = raw as Record<string, unknown>;
        const method = message["method"];
        if (typeof method !== "string" || message["jsonrpc"] !== "2.0") return false;

        // SDK 2.3.1 校验新版 Mcp-Method 与正文的一致性；这里同样拒绝歧义输入。
        const header = request.headers.get("mcp-method");
        if (header !== null && header !== method) return false;
        if (method === "resources/read") {
            const params = message["params"];
            if (!params || typeof params !== "object" || Array.isArray(params)) return false;
            const uri = (params as Record<string, unknown>)["uri"];
            return typeof uri === "string" && resourceUris.has(uri);
        }
        return [
            "server/discover",
            "initialize",
            "notifications/initialized",
            "ping",
            "tools/list",
            "resources/list",
            "resources/templates/list",
        ].includes(method);
    } catch {
        return false;
    }
}
