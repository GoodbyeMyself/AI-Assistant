/** 经 Governance 统一网关访问下游微服务的 fetch 封装。 */

import { buildGovernanceGatewayHeaders } from "./gateway-headers.js";
import type { GovernanceRequestContext } from "./types.js";

/**
 * 在出站请求上附加 Bearer、租户/主体头及允许转发的自定义头。
 * 所有 YAML 配置化 Tool 的业务 HTTP 均经此函数发出。
 */
export async function gatewayFetch(
    ctx: GovernanceRequestContext,
    path: string,
    init: RequestInit & { signal: AbortSignal },
): Promise<Response> {
    const baseUrl = process.env["GOVERNANCE_GATEWAY_BASE_URL"];
    if (baseUrl === undefined || baseUrl.length === 0) {
        throw new Error("GOVERNANCE_GATEWAY_BASE_URL is not configured.");
    }

    const url = new URL(path, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
    const headers = new Headers(init.headers);

    for (const [name, value] of Object.entries(buildGovernanceGatewayHeaders(ctx))) {
        headers.set(name, value);
    }

    return fetch(url, {
        ...init,
        headers,
        signal: init.signal,
    });
}
