/** execute 模块；所属目录：product-a-mcp/src/configured-tools。 */

import { beginWrite, requireWriteApproval } from "../security/write-governance.js";
import { classifyBusinessRejection } from "./business-error.js";
import { resolveProductARequestContext } from "../api/auth-context.js";
import type { ProductAAuthSource } from "../api/auth-source.js";
import { gatewayFetch } from "../api/gateway-fetch.js";
import { compileSchema, projectResult, type ConfiguredTool } from "./schema.js";
import { protectConfiguredResult } from "../security/data-protection.js";
import { persistProtectionAudit, prepareProtectionAudit } from "../audit/protection-audit.js";

/** 执行Configured工具。 */
export async function executeConfiguredTool(
    tool: ConfiguredTool,
    raw: unknown,
    auth: ProductAAuthSource,
) {
    const input = compileSchema(tool.inputSchema).parse(raw) as Record<string, unknown>;
    // Configured real API calls never use Mock identity or development fallback tokens.
    const extra = auth.authInfo?.extra;
    if (
        !auth.authInfo?.token ||
        typeof extra?.["subjectId"] !== "string" ||
        typeof extra["tenantId"] !== "string" ||
        extra["purpose"] === "discovery"
    )
        throw new Error("Authenticated business context required.");

    /** 提供scalar。 */
    const scalar = (name: string): string => {
        const value = input[name];
        if (!["string", "number", "boolean"].includes(typeof value))
            throw new Error("Expected scalar request parameter.");
        const text = String(value);
        if (text === "." || text === ".." || /[%/\\?#]/.test(text))
            throw new Error("Unsafe path parameter.");
        return text;
    };
    const path = tool.request.path.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (_, key: string) =>
        encodeURIComponent(scalar(tool.request.pathParams[key]!)),
    );
    if (path.startsWith("//")) throw new Error("Invalid gateway path.");
    const query = new URLSearchParams();
    for (const [key, source] of Object.entries(tool.request.query)) {
        const value = input[source];
        if (value !== undefined) {
            if (!["string", "number", "boolean"].includes(typeof value))
                throw new Error("Expected scalar query parameter.");
            query.set(key, String(value));
        }
    }
    let body = Object.fromEntries(
        Object.entries(tool.request.body)
            .filter(([, source]) => input[source] !== undefined)
            .map(([key, source]) => [key, input[source]]),
    );
    const signal = AbortSignal.any([auth.signal, AbortSignal.timeout(15000)]);
    const base = new URL(process.env["PRODUCT_A_GATEWAY_BASE_URL"] ?? "");
    const businessHttp =
        process.env["PRODUCT_A_AUTH_MODE"] === "business" &&
        process.env["PRODUCT_A_GATEWAY_ALLOW_LOCAL_HTTP"] === "true" &&
        base.origin === process.env["PRODUCT_A_GATEWAY_ALLOWED_ORIGIN"] &&
        ["product-a-gateway", "127.0.0.1", "localhost"].includes(base.hostname) &&
        base.port === "8080";
    if (
        process.env["PRODUCT_A_AUTH_MODE"] === "business" &&
        extra?.["businessAuthenticated"] !== true
    )
        throw new Error("Verified business identity required.");
    if (
        !["http:", "https:"].includes(base.protocol) ||
        base.username ||
        base.password ||
        (process.env["NODE_ENV"] === "production" && base.protocol !== "https:" && !businessHttp)
    )
        throw new Error("Invalid approved gateway URL.");
    const context = resolveProductARequestContext(auth);
    prepareProtectionAudit(auth);

    /** 保护当前状态。 */
    const protect = (data: unknown) =>
        protectConfiguredResult(data, tool.response.protection, tool.name, (event) =>
            persistProtectionAudit(event, auth),
        );
    let receipt: ReturnType<typeof beginWrite> | undefined;
    if (tool.risk !== "read") {
        const key = requireWriteApproval(tool.name, input, auth);
        if (tool.request.method === "PUT" && Object.keys(body).length === 0)
            throw new Error("No update fields supplied.");
        receipt = beginWrite(key, tool.name, input, auth);
        if (receipt.cached)
            return compileSchema(tool.response.outputSchema).parse(
                protect(receipt.cached),
            ) as Record<string, unknown>;
    }
    if (tool.request.mergeFrom) {
        const baselineResponse = await gatewayFetch({ ...context, forwardHeaders: {} }, path, {
            method: "GET",
            redirect: "error",
            signal,
        });
        const baseline = (await readJsonResponse(baselineResponse)) as {
            success?: boolean;
            data?: Record<string, unknown>;
        };
        if (baseline.success !== true || !baseline.data || typeof baseline.data !== "object")
            throw new Error("Cannot read current record.");
        body = {
            ...Object.fromEntries(
                tool.request.mergeFrom.fields
                    .filter((key) => Object.hasOwn(baseline.data!, key))
                    .map((key) => [key, baseline.data![key]]),
            ),
            ...body,
        };
    }
    const response = await gatewayFetch(
        { ...context, forwardHeaders: {} },
        `${path}${query.size ? `?${query}` : ""}`,
        {
            method: tool.request.method,
            redirect: "error",
            signal,
            ...(["POST", "PUT"].includes(tool.request.method)
                ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }
                : {}),
        },
    );
    let data = await readJsonResponse(response, tool.name);
    if (tool.response.successPath) {
        let status: unknown = data;
        for (const key of tool.response.successPath.split(".")) {
            status =
                status !== null && typeof status === "object" && Object.hasOwn(status, key)
                    ? (status as Record<string, unknown>)[key]
                    : undefined;
        }
        if (status !== true) throw new Error("Business API rejected the request.");
    }
    for (const key of tool.response.dataPath?.split(".") ?? []) {
        if (data === null || typeof data !== "object" || !Object.hasOwn(data, key))
            throw new Error("Missing response path.");
        data = (data as Record<string, unknown>)[key];
    }
    if (tool.response.wrap) data = { [tool.response.wrap]: data };
    if (tool.response.project) data = projectResult(data, tool.response.outputSchema);
    const outputSchema = compileSchema(tool.response.outputSchema);
    // Preserve strict upstream contract validation before removing sensitive fields.
    const validated = outputSchema.parse(data);
    const result = outputSchema.parse(protect(validated)) as Record<string, unknown>;
    receipt?.complete(result);
    return result;
}

/** 读取JSON响应。 */
async function readJsonResponse(response: Response, toolName?: string): Promise<unknown> {
    try {
        if (!response.headers.get("content-type")?.includes("application/json"))
            throw new Error("Expected JSON response.");
        if (!response.body) throw new Error("Missing response body.");
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
            while (true) {
                const chunk = await reader.read();
                if (chunk.done) break;
                size += chunk.value.byteLength;
                if (size > 1048576) throw new Error("Response exceeds 1 MiB.");
                chunks.push(chunk.value);
            }
        } finally {
            await reader.cancel();
        }
        const result: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!response.ok) {
            classifyBusinessRejection(toolName, response.status, result);
            throw new Error("Upstream request failed.");
        }
        return result;
    } finally {
        await response.body?.cancel().catch(() => undefined);
    }
}
