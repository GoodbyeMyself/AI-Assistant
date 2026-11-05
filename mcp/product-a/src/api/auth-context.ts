/** auth-context 模块；所属目录：mcp/product-a/src/api。 */

import type { ProductAAuthSource } from "./auth-source.js";
import type { ProductARequestContext } from "./types.js";

/** No development token or caller-provided identity fallback. */
export function resolveProductARequestContext(source: ProductAAuthSource): ProductARequestContext {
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
    )
        throw new Error("Authenticated business context required.");
    return { subjectId, tenantId, gatewayAccessToken: info.token, forwardHeaders: {} };
}
