/**
 * 将 MCP 侧认证来源解析为调用统一网关所需的请求上下文。
 * 不提供开发用 Mock Token 或调用方自行传入的身份回退。
 */

import type { GovernanceAuthSource } from "./auth-source.js";
import type { GovernanceRequestContext } from "./types.js";

/**
 * 从 SDK authInfo 提取 subjectId、tenantId 与网关 Bearer。
 * discovery 用途凭证仅允许列举 Tool，不得执行业务调用。
 */
export function resolveGovernanceRequestContext(source: GovernanceAuthSource): GovernanceRequestContext {
    source.signal.throwIfAborted();

    const info = source.authInfo;
    const subjectId = info?.extra?.["subjectId"];
    const tenantId = info?.extra?.["tenantId"];

    if (
        !info?.token ||
        typeof subjectId !== "string" ||
        !subjectId ||
        typeof tenantId !== "string" ||
        !tenantId ||
        info.extra?.["purpose"] === "discovery"
    ) {
        throw new Error("Authenticated business context required.");
    }

    return { subjectId, tenantId, gatewayAccessToken: info.token, forwardHeaders: {} };
}
