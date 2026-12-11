/** 验证 business-auth 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { authenticateGovernanceBusinessToken } from "../dist/http/business-auth.js";
import {
    authenticateDiscoveryToken,
    discoveryRequestAllowed,
} from "../dist/http/discovery-auth.js";
import { resolveAuthInfoFromRequest } from "../dist/http/verify-bearer.js";
import { createGovernanceMcpHttpHandler } from "../dist/http/create-handler.js";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { fileURLToPath } from "node:url";

test("MCP business identity is restored only from approved upstream profile", async (t) => {
    const names = [
        "GOVERNANCE_GATEWAY_BASE_URL",
        "GOVERNANCE_GATEWAY_ALLOWED_ORIGIN",
        "GOVERNANCE_GATEWAY_ALLOW_LOCAL_HTTP",
        "GOVERNANCE_TENANT_ID",
    ];
    const previous = Object.fromEntries(names.map((key) => [key, process.env[key]]));
    t.after(() => {
        for (const key of names) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    });
    Object.assign(process.env, {
        GOVERNANCE_GATEWAY_BASE_URL: "http://127.0.0.1:8080",
        GOVERNANCE_GATEWAY_ALLOWED_ORIGIN: "http://127.0.0.1:8080",
        GOVERNANCE_GATEWAY_ALLOW_LOCAL_HTTP: "true",
        GOVERNANCE_TENANT_ID: "product-a",
    });
    t.mock.method(globalThis, "fetch", async (url, init) => {
        assert.equal(String(url), "http://127.0.0.1:8080/api/auth-center/me");
        assert.equal(init.headers.Authorization, "Bearer business-test-token");
        return Response.json({
            success: true,
            data: { id: 7, username: "actual-user", status: "ENABLED" },
        });
    });
    const signal = new AbortController().signal;
    const authenticated = await authenticateGovernanceBusinessToken("business-test-token", signal);
    assert.equal(authenticated.extra.subjectId, "7");
    assert.equal(authenticated.extra.businessAuthenticated, true);
    assert.equal(Object.hasOwn(authenticated.extra, "businessAdmin"), false);
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({
            success: true,
            data: { id: 7, username: "actual-user", status: "ENABLED", role: "ADMIN" },
        }),
    );
    assert.equal(
        (await authenticateGovernanceBusinessToken("business-test-token", signal)).extra
            .businessAdmin,
        undefined,
    );
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({
            success: true,
            data: { id: 7, username: "actual-user", status: "DISABLED" },
        }),
    );
    assert.equal(await authenticateGovernanceBusinessToken("business-test-token", signal), undefined);
    t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
    assert.equal(await authenticateGovernanceBusinessToken("business-test-token", signal), undefined);
    process.env.GOVERNANCE_GATEWAY_BASE_URL = "http://unapproved.example:8080";
    assert.equal(await authenticateGovernanceBusinessToken("business-test-token", signal), undefined);
});

test("dedicated discovery identity lists tools and static Skills but cannot execute business methods", async (t) => {
    const names = [
        "GOVERNANCE_MCP_DISCOVERY_TOKEN",
        "GOVERNANCE_AUTH_MODE",
        "GOVERNANCE_MCP_TOOLS_DIR",
        "GOVERNANCE_MCP_SKILLS_DIR",
    ];
    const previous = Object.fromEntries(names.map((key) => [key, process.env[key]]));
    t.after(() => {
        for (const key of names) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    });
    const token = "test-only-discovery-credential-".repeat(2);
    Object.assign(process.env, {
        GOVERNANCE_MCP_DISCOVERY_TOKEN: token,
        GOVERNANCE_AUTH_MODE: "business",
        GOVERNANCE_MCP_TOOLS_DIR: fileURLToPath(new URL("../tools/", import.meta.url)),
        GOVERNANCE_MCP_SKILLS_DIR: fileURLToPath(new URL("../skills/", import.meta.url)),
    });
    // 发现不访问业务身份接口；若误用业务凭证路径，测试立即失败。
    t.mock.method(globalThis, "fetch", async () => {
        throw new Error("Unexpected business request");
    });
    assert.equal(authenticateDiscoveryToken("wrong"), undefined);
    const app = createGovernanceMcpHttpHandler();
    const client = new Client({ name: "discovery-test", version: "1" });
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
        authProvider: { token: async () => token },
        fetch: async (input, init) => {
            const request = new Request(input, init);
            // 内存适配不经过网络栈，需补齐真实 HTTP 请求自动携带的 Host。
            if (!request.headers.has("host")) {
                request.headers.set("host", new URL(request.url).host);
            }
            const identity = await resolveAuthInfoFromRequest(request);
            assert.equal(identity?.extra?.purpose, "discovery");
            return app.fetch(request, identity);
        },
    });
    try {
        await client.connect(transport);
        assert.equal((await client.listTools()).tools.length, 23);
        const catalog = await client.readResource({ uri: "assistant-skill://catalog/v1" });
        assert.equal(JSON.parse(catalog.contents[0].text).skills.length, 2);
        assert.ok(
            (await client.readResource({ uri: "assistant-skill://platform-capabilities/SKILL.md" }))
                .contents.length,
        );
        const identity = authenticateDiscoveryToken(token);
        // 单独校验 Host 防护，不能让后续权限断言误命中 Host 拒绝。
        for (const host of [undefined, "unapproved.example"]) {
            const response = await app.fetch(
                new Request("http://localhost/mcp", {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        ...(host === undefined ? {} : { host }),
                    },
                    body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }),
                }),
                identity,
            );
            assert.equal(response.status, 403);
            const body = await response.json();
            assert.match(body.error.message, host === undefined ? /Missing Host/ : /Invalid Host/);
        }
        for (const message of [
            { method: "tools/call", params: { name: "list_data_sources", arguments: {} } },
            { method: "resources/read", params: { uri: "business://private" } },
            { method: "unknown/method", params: {} },
        ]) {
            const response = await app.fetch(
                new Request("http://localhost/mcp", {
                    method: "POST",
                    headers: { "content-type": "application/json", host: "localhost" },
                    body: JSON.stringify({ jsonrpc: "2.0", id: 10, ...message }),
                }),
                identity,
            );
            assert.equal(response.status, 403);
            assert.equal(
                (await response.json()).error,
                "Discovery credentials cannot access this method or resource.",
            );
        }
        for (const raw of [[], [{ jsonrpc: "2.0", method: "tools/list", id: 1 }], null]) {
            assert.equal(
                await discoveryRequestAllowed(
                    new Request("http://localhost/mcp", {
                        method: "POST",
                        body: JSON.stringify(raw),
                    }),
                    new Set(),
                ),
                false,
            );
        }
        const mismatch = new Request("http://localhost/mcp", {
            method: "POST",
            headers: { "mcp-method": "tools/call" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        });
        assert.equal(await discoveryRequestAllowed(mismatch, new Set()), false);
        delete process.env.GOVERNANCE_MCP_DISCOVERY_TOKEN;
        assert.equal(authenticateDiscoveryToken(token), undefined);
        process.env.GOVERNANCE_MCP_DISCOVERY_TOKEN = token;
    } finally {
        await client.close();
        await app.close();
    }
});
