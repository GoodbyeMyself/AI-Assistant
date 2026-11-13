/** 用显式测试身份验证路由拆分后的入口安全边界，不访问真实账号或业务系统。 */
import assert from "node:assert/strict";
import test from "node:test";
import {
    createApiHandler,
    FixedWindowRateLimiter,
    ServiceError,
} from "../../apps/agent-server/dist/index.js";

const principal = {
    id: "test-user",
    tenantId: "test-tenant",
    displayName: "测试用户",
    permissionScopes: [],
    authorizedObjectIds: [],
};
const runId = "11111111-1111-4111-8111-111111111111";

/** 每个测试显式注入身份与最小依赖，避免认证配置回退。 */
function fixture(overrides = {}) {
    return createApiHandler({
        identity: { authenticate: async () => principal },
        service: {},
        ...overrides,
    });
}

/** 构造同源入口请求，不发送网络调用。 */
function request(path, method = "GET", payload, headers = {}) {
    return new Request(`https://assistant.test${path}`, {
        method,
        headers,
        ...(payload === undefined ? {} : { body: payload }),
    });
}

/** 检查统一错误信封和安全头，不泄露内部异常。 */
async function expectError(response, status, code) {
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const error = await response.json();
    assert.equal(error.code, code);
    assert.match(error.traceId, /^[0-9a-f-]{36}$/i);
    return error;
}

test("公开配置与 OpenAPI 不调用业务身份，非 API 路径保持 404", async () => {
    let calls = 0;
    const handler = fixture({
        identity: {
            authenticate: async () => {
                calls++;
                throw new ServiceError("UNAUTHORIZED", "Login required.", 401);
            },
        },
    });
    for (const path of ["/api/v1/auth/config", "/api/v1/openapi.json"])
        assert.equal((await handler(request(path))).status, 200);
    await expectError(await handler(request("/outside")), 404, "NOT_FOUND");
    assert.equal(calls, 0);
});

test("鉴权拒绝先于所有受保护的功能处理", async () => {
    let touched = 0;
    const service = new Proxy(
        {},
        {
            get() {
                touched++;
                throw new Error("service accessed before authentication");
            },
        },
    );
    const handler = fixture({
        service,
        identity: {
            authenticate: async () => {
                throw new ServiceError("UNAUTHORIZED", "Login required.", 401);
            },
        },
    });
    for (const path of [
        "/api/v1/sessions",
        "/api/v1/models",
        "/api/v1/run-traces",
        "/api/v1/run-evaluation",
        "/api/v1/mcp/connections",
        "/api/v1/attachments/policy",
        "/api/v1/identity",
    ])
        await expectError(await handler(request(path)), 401, "UNAUTHORIZED");
    assert.equal(touched, 0);
});

test("不同功能共享同一主体限流，取消豁免仍校验身份", async () => {
    let authenticated = 0;
    const cancelled = [];
    const handler = fixture({
        identity: {
            authenticate: async () => {
                authenticated++;
                return principal;
            },
        },
        rateLimiter: new FixedWindowRateLimiter(1, 60000),
        service: { runner: { cancel: async (...args) => cancelled.push(args) } },
    });
    assert.equal((await handler(request("/api/v1/identity"))).status, 200);
    const blocked = await handler(request("/api/v1/models"));
    await expectError(blocked, 429, "RATE_LIMITED");
    assert.equal(blocked.headers.get("retry-after"), "60");
    assert.equal((await handler(request(`/api/v1/runs/${runId}/cancel`, "POST"))).status, 202);
    assert.deepEqual(cancelled, [[runId, principal]]);
    await expectError(await handler(request("/api/v1/sessions")), 429, "RATE_LIMITED");
    assert.equal(authenticated, 4);
});

test("匹配路由消费 JSON，非法及超过 64KiB 请求在服务调用前拒绝", async () => {
    const saved = [];
    const handler = fixture({
        service: {
            createSession: async (...args) => {
                saved.push(args);
                return { id: runId };
            },
        },
    });
    await expectError(await handler(request("/api/v1/sessions", "POST", "{")), 400, "INVALID_JSON");
    await expectError(
        await handler(request("/api/v1/sessions", "POST", "x".repeat(65537))),
        413,
        "PAYLOAD_TOO_LARGE",
    );
    await expectError(
        await handler(request("/api/v1/sessions", "POST", "{}", { "content-length": "65537" })),
        413,
        "PAYLOAD_TOO_LARGE",
    );
    assert.equal(saved.length, 0);
    assert.equal(
        (await handler(request("/api/v1/sessions", "POST", '{"mode":"standalone"}'))).status,
        201,
    );
    assert.deepEqual(saved, [[{ mode: "standalone" }, principal]]);
});

test("未知方法和路径不误读请求体，功能关闭与内部错误保持原信封", async () => {
    const handler = fixture();
    await expectError(await handler(request("/api/v1/sessions", "PUT", "{")), 404, "NOT_FOUND");
    await expectError(
        await handler(request("/api/v1/models/unknown", "POST", "{")),
        404,
        "NOT_FOUND",
    );
    await expectError(
        await handler(request("/api/v1/attachments/policy")),
        503,
        "ATTACHMENTS_UNAVAILABLE",
    );
    const failing = fixture({
        mcpManagement: {
            list() {
                throw new Error("private upstream details");
            },
        },
    });
    const error = await expectError(
        await failing(request("/api/v1/mcp/connections")),
        500,
        "INTERNAL_ERROR",
    );
    assert.equal(error.message, "An internal error occurred.");
});

test("未知账户认证路径不回落到另一身份通道", async () => {
    let fallback = 0;
    const handler = fixture({
        accounts: { authenticate: async () => principal },
        identity: {
            authenticate: async () => {
                fallback++;
                return principal;
            },
        },
    });
    await expectError(await handler(request("/api/v1/auth/unknown")), 404, "NOT_FOUND");
    assert.equal(fallback, 0);
});
