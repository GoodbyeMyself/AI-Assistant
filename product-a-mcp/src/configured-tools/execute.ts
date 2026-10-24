import { resolveProductARequestContext } from "../api/auth-context.js";
import type { ProductAAuthSource } from "../api/auth-source.js";
import { gatewayFetch } from "../api/gateway-fetch.js";
import { compileSchema, projectResult, type ConfiguredTool } from "./schema.js";

export async function executeConfiguredTool(tool: ConfiguredTool, raw: unknown, auth: ProductAAuthSource) {
  const input = compileSchema(tool.inputSchema).parse(raw) as Record<string, unknown>;
  // Configured real API calls never use Mock identity or development fallback tokens.
  const extra = auth.authInfo?.extra;
  if (!auth.authInfo?.token || typeof extra?.["subjectId"] !== "string" ||
      typeof extra["tenantId"] !== "string" || extra["purpose"] === "discovery")
    throw new Error("Authenticated business context required.");
  const scalar = (name: string): string => {
    const value = input[name];
    if (!["string", "number", "boolean"].includes(typeof value)) throw new Error("Expected scalar request parameter.");
    const text = String(value);
    if (text === "." || text === ".." || /[%/\\?#]/.test(text)) throw new Error("Unsafe path parameter.");
    return text;
  };
  const path = tool.request.path.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g,
    (_, key: string) => encodeURIComponent(scalar(tool.request.pathParams[key]!)));
  if (path.startsWith("//")) throw new Error("Invalid gateway path.");
  const query = new URLSearchParams();
  for (const [key, source] of Object.entries(tool.request.query)) {
    const value = input[source];
    if (value !== undefined) {
      if (!["string", "number", "boolean"].includes(typeof value)) throw new Error("Expected scalar query parameter.");
      query.set(key, String(value));
    }
  }
  const body = Object.fromEntries(Object.entries(tool.request.body)
    .filter(([, source]) => input[source] !== undefined).map(([key, source]) => [key, input[source]]));
  const signal = AbortSignal.any([auth.signal, AbortSignal.timeout(15000)]);
  const base = new URL(process.env["PRODUCT_A_GATEWAY_BASE_URL"] ?? "");
  const businessHttp = process.env["PRODUCT_A_AUTH_MODE"] === "business" &&
    process.env["PRODUCT_A_GATEWAY_ALLOW_LOCAL_HTTP"] === "true" &&
    base.origin === process.env["PRODUCT_A_GATEWAY_ALLOWED_ORIGIN"] &&
    ["product-a-gateway", "127.0.0.1", "localhost"].includes(base.hostname) && base.port === "8080";
  if (process.env["PRODUCT_A_AUTH_MODE"] === "business" && extra?.["businessAuthenticated"] !== true)
    throw new Error("Verified business identity required.");
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password ||
      (process.env["NODE_ENV"] === "production" && base.protocol !== "https:" && !businessHttp))
    throw new Error("Invalid approved gateway URL.");
  const context = resolveProductARequestContext(auth);
  const response = await gatewayFetch({ ...context, forwardHeaders: {} }, `${path}${query.size ? `?${query}` : ""}`, {
    method: tool.request.method, redirect: "error", signal,
    ...(tool.request.method === "POST" ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}),
  });
  try {
    if (!response.ok) throw new Error("Upstream request failed.");
    if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Expected JSON response.");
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
    } finally { await reader.cancel(); }
    let data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (tool.response.successPath) {
      let status: unknown = data;
      for (const key of tool.response.successPath.split(".")) {
        status = status !== null && typeof status === "object" && Object.hasOwn(status, key)
          ? (status as Record<string, unknown>)[key] : undefined;
      }
      if (status !== true) throw new Error("Business API rejected the request.");
    }
    for (const key of tool.response.dataPath?.split(".") ?? []) {
      if (data === null || typeof data !== "object" || !Object.hasOwn(data, key)) throw new Error("Missing response path.");
      data = (data as Record<string, unknown>)[key];
    }
    if (tool.response.wrap) data = { [tool.response.wrap]: data };
    if (tool.response.project) data = projectResult(data, tool.response.outputSchema);
    return compileSchema(tool.response.outputSchema).parse(data) as Record<string, unknown>;
  } finally { await response.body?.cancel().catch(() => undefined); }
}
