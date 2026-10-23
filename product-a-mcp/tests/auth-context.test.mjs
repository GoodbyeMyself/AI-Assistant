/** 验证 HTTP Bearer → `ProductARequestContext` 映射（不启动 HTTP 服务）。 */
import assert from "node:assert/strict";
import test from "node:test";

import { resolveProductARequestContext } from "../dist/api/auth-context.js";

test("resolveProductARequestContext maps Bearer token to gateway access token", () => {
  const context = resolveProductARequestContext({
    signal: AbortSignal.timeout(1000),
    authInfo: {
      token: "gateway-token-abc",
      clientId: "platform",
      scopes: ["read"],
      extra: { subjectId: "user-9", tenantId: "tenant-1" },
    },
    request: new Request("http://127.0.0.1/mcp", {
      headers: {
        "X-Product-A-Trace": "trace-1",
      },
    }),
  });

  assert.equal(context.gatewayAccessToken, "gateway-token-abc");
  assert.equal(context.subjectId, "user-9");
  assert.equal(context.tenantId, "tenant-1");
  assert.equal(context.forwardHeaders["x-product-a-trace"], "trace-1");
});
