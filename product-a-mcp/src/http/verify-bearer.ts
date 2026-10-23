/**
 * MCP HTTP 边的 Bearer 解析（Resource Server 侧）。
 *
 * 注意：SDK `createMcpHandler` 本身不校验 Token；本模块在 `node-server` 中于
 * 调用 `handler.fetch` 前执行。生产应替换为 JWT 验签或与主平台一致的令牌内省，
 * 并将 claims 写入 `authInfo.extra`（如 subjectId、tenantId）。
 */
import type { AuthInfo } from "@modelcontextprotocol/server";

function parseBearerToken(authorization: string | null): string | undefined {
  if (authorization === null) {
    return undefined;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  const token = match?.[1]?.trim();
  return token !== undefined && token.length > 0 ? token : undefined;
}

/**
 * 将入站 `Authorization: Bearer` 转为 MCP `authInfo`（pass-through 给 handler）。
 * 生产应替换为 JWT 校验 / 令牌内省；此处支持开发期固定 Token 比对。
 */
export function resolveAuthInfoFromRequest(request: Request): AuthInfo | undefined {
  const token = parseBearerToken(request.headers.get("authorization"));
  if (token === undefined) {
    return undefined;
  }

  const expected = process.env["PRODUCT_A_MCP_EXPECTED_BEARER"];
  if (expected !== undefined && expected.length > 0 && token !== expected) {
    return undefined;
  }

  const subjectId = request.headers.get("x-subject-id") ?? "mock-subject-001";
  const tenantId = request.headers.get("x-tenant-id") ?? "mock-tenant-east";

  return {
    token,
    clientId: request.headers.get("x-mcp-client-id") ?? "product-a-platform",
    scopes: ["read"],
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    extra: {
      subjectId,
      tenantId,
    },
  };
}

export function unauthorizedResponse(): Response {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      "WWW-Authenticate": 'Bearer realm="product-a-mcp"',
    },
  });
}
