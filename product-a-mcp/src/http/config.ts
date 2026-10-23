/**
 * Streamable HTTP 监听配置（环境变量驱动）。
 * 详见 `product-a-mcp/README.md` 中的变量表。
 */
export interface ProductAHttpServerConfig {
  readonly host: string;
  readonly port: number;
  readonly path: string;
  readonly requireBearerAuth: boolean;
}

function readPort(): number {
  const raw = process.env["PRODUCT_A_MCP_HTTP_PORT"] ?? "3101";
  const port = Number.parseInt(raw, 10);
  if (!Number.isFinite(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PRODUCT_A_MCP_HTTP_PORT: ${raw}`);
  }
  return port;
}

export function readProductAHttpServerConfig(): ProductAHttpServerConfig {
  const requireBearerAuth =
    (process.env["PRODUCT_A_MCP_REQUIRE_AUTH"] ?? "true").toLowerCase() !== "false";
  const path = process.env["PRODUCT_A_MCP_HTTP_PATH"] ?? "/mcp";
  if (!path.startsWith("/")) {
    throw new Error("PRODUCT_A_MCP_HTTP_PATH must start with '/'.");
  }

  return {
    host: process.env["PRODUCT_A_MCP_HTTP_HOST"] ?? "127.0.0.1",
    port: readPort(),
    path,
    requireBearerAuth,
  };
}
