/**
 * 业务 Bearer 校验：调用已批准的原系统网关内省 Token，
 * 禁止本地解码未验签的 JWT 声明。
 */

import type { AuthInfo } from "@modelcontextprotocol/server";

/**
 * 向 `/api/auth-center/me` 发起内省，成功则构造 MCP authInfo。
 * 网关 origin、协议与响应体大小均受环境变量与硬编码边界约束。
 */
export async function authenticateGovernanceBusinessToken(
    token: string,
    signal: AbortSignal,
): Promise<AuthInfo | undefined> {
    const base = process.env["GOVERNANCE_GATEWAY_BASE_URL"];
    if (!base || token.length > 8192) {
        return undefined;
    }

    const url = new URL("/api/auth-center/me", base);
    const approved = process.env["GOVERNANCE_GATEWAY_ALLOWED_ORIGIN"];

    if (
        url.origin !== approved ||
        url.username ||
        url.password ||
        (url.protocol !== "https:" &&
            !(
                process.env["GOVERNANCE_GATEWAY_ALLOW_LOCAL_HTTP"] === "true" &&
                ["governance-gateway", "product-a-gateway", "127.0.0.1", "localhost"].includes(
                    url.hostname,
                ) &&
                url.port === "8080"
            ))
    ) {
        return undefined;
    }

    try {
        const response = await fetch(url, {
            headers: { Authorization: `Bearer ${token}` },
            redirect: "error",
            signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        });

        if (!response.ok || !response.body) {
            return undefined;
        }

        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;

        try {
            while (true) {
                const part = await reader.read();
                if (part.done) {
                    break;
                }
                size += part.value.byteLength;
                if (size > 65536) {
                    return undefined;
                }
                chunks.push(part.value);
            }
        } finally {
            await reader.cancel();
        }

        const raw = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
        const data = raw["data"] as Record<string, unknown> | undefined;

        if (
            raw["success"] !== true ||
            !data ||
            data["status"] !== "ENABLED" ||
            (typeof data["id"] !== "number" && typeof data["id"] !== "string") ||
            typeof data["username"] !== "string"
        ) {
            return undefined;
        }

        return {
            token,
            clientId: "product-a-business",
            scopes: ["business"],
            extra: {
                subjectId: String(data["id"]),
                tenantId: process.env["GOVERNANCE_TENANT_ID"] ?? "product-a",
                purpose: "tool",
                businessAuthenticated: true,
            },
        };
    } catch {
        return undefined;
    }
}
