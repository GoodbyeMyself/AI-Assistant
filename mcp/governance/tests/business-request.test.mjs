/** 验证业务 HTTP 方法边界，以及不列工具即可执行的官方 SDK 调用路径。 */

import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { businessRequestAllowed } from "../dist/http/business-request.js";
import { createGovernanceMcpHttpHandler } from "../dist/http/create-handler.js";
import { resolveAuthInfoFromRequest } from "../dist/http/verify-bearer.js";

/** 构造内存 HTTP 请求，Host 显式设置以避免权限测试误命中 Host 防护。 */
const requestFor = (method, options = {}) =>
    new Request("http://localhost/mcp", {
        method: "POST",
        headers: { host: "localhost", "content-type": "application/json", ...options.headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...options.message }),
    });

test("business method allowlist rejects metadata, batches and ambiguous envelopes", async () => {
    for (const method of [
        "server/discover",
        "initialize",
        "notifications/initialized",
        "ping",
        "tools/call",
    ])
        assert.equal(await businessRequestAllowed(requestFor(method)), true, method);
    for (const method of [
        "tools/list",
        "resources/list",
        "resources/templates/list",
        "resources/read",
        "prompts/list",
        "unknown/method",
    ])
        assert.equal(await businessRequestAllowed(requestFor(method)), false, method);
    for (const raw of [
        null,
        [],
        [{ jsonrpc: "2.0", id: 1, method: "tools/call" }],
        { method: "tools/call" },
    ])
        assert.equal(
            await businessRequestAllowed(
                new Request("http://localhost/mcp", {
                    method: "POST",
                    body: JSON.stringify(raw),
                }),
            ),
            false,
        );
    assert.equal(await businessRequestAllowed(new Request("http://localhost/mcp")), false);
    assert.equal(
        await businessRequestAllowed(
            new Request("http://localhost/mcp", {
                method: "POST",
                body: "invalid-json",
            }),
        ),
        false,
    );
    assert.equal(
        await businessRequestAllowed(
            requestFor("tools/call", {
                headers: { "mcp-method": "tools/list" },
            }),
        ),
        false,
    );
    assert.equal(
        await businessRequestAllowed(
            requestFor("tools/call", {
                message: { jsonrpc: "1.0" },
            }),
        ),
        false,
    );
});

test("SDK uses management definitions and calls with the verified business token without listing tools", async (t) => {
    const values = {
        GOVERNANCE_AUTH_MODE: "business",
        GOVERNANCE_MCP_DISCOVERY_TOKEN: "test-only-management-credential-".repeat(2),
        GOVERNANCE_GATEWAY_BASE_URL: "http://127.0.0.1:8080",
        GOVERNANCE_GATEWAY_ALLOWED_ORIGIN: "http://127.0.0.1:8080",
        GOVERNANCE_GATEWAY_ALLOW_LOCAL_HTTP: "true",
        GOVERNANCE_TENANT_ID: "product-a",
        GOVERNANCE_MCP_TOOLS_DIR: fileURLToPath(new URL("../tools/", import.meta.url)),
        GOVERNANCE_MCP_SKILLS_DIR: fileURLToPath(new URL("../skills/", import.meta.url)),
        NODE_ENV: "test",
    };
    const previous = Object.fromEntries(
        [...Object.keys(values), "GOVERNANCE_PROTECTION_AUDIT_DIR"].map((key) => [
            key,
            process.env[key],
        ]),
    );
    Object.assign(process.env, values);
    delete process.env.GOVERNANCE_PROTECTION_AUDIT_DIR;
    t.after(() => {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    const token = "test-only-business-token";
    let businessCalls = 0;
    // 只有测试替身模拟网关；生产仍由真实内省与原接口最终鉴权。
    t.mock.method(globalThis, "fetch", async (url, init) => {
        assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${token}`);
        if (String(url) === "http://127.0.0.1:8080/api/auth-center/me")
            return Response.json({
                success: true,
                data: { id: 7, username: "user", status: "ENABLED", role: "ADMIN" },
            });
        assert.equal(String(url), "http://127.0.0.1:8080/iot-device/devices");
        businessCalls++;
        return Response.json({ success: true, data: [] });
    });
    const app = createGovernanceMcpHttpHandler();
    const methods = [];
    /** 通过真实入口解析身份，记录业务连接的方法而不记录 Token。 */
    const connect = async (credential, label) => {
        const client = new Client({ name: label, version: "1" });
        const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
            authProvider: { token: async () => credential },
            fetch: async (input, init) => {
                const request = new Request(input, init);
                request.headers.set("host", "localhost");
                if (label === "business" && request.method === "POST")
                    methods.push((await request.clone().json()).method);
                return app.fetch(request, await resolveAuthInfoFromRequest(request));
            },
        });
        try {
            await client.connect(transport);
            return client;
        } catch (error) {
            await client.close();
            throw error;
        }
    };
    let management;
    let business;
    try {
        management = await connect(values.GOVERNANCE_MCP_DISCOVERY_TOKEN, "management");
        const definition = (await management.listTools()).tools.find(
            (tool) => tool.name === "list_devices",
        );
        assert.ok(definition);
        business = await connect(token, "business");
        const result = await business.callTool(
            { name: definition.name, arguments: {} },
            { toolDefinition: definition },
        );
        assert.notEqual(result.isError, true);
        assert.deepEqual(result.structuredContent, { items: [] });
        assert.equal(businessCalls, 1);
        assert.ok(methods.includes("tools/call"));
        assert.ok(!methods.includes("tools/list"));

        const identity = await resolveAuthInfoFromRequest(
            new Request("http://localhost/mcp", {
                headers: { authorization: `Bearer ${token}` },
            }),
        );
        for (const method of [
            "tools/list",
            "resources/list",
            "resources/templates/list",
            "resources/read",
            "unknown/method",
        ]) {
            const response = await app.fetch(requestFor(method), identity);
            assert.equal(response.status, 403, method);
            assert.equal(
                (await response.json()).error,
                "Business credentials cannot access this method or resource.",
            );
        }
        assert.equal((await app.fetch(requestFor("tools/call"))).status, 401);
        assert.equal(
            (
                await app.fetch(requestFor("tools/call"), {
                    ...identity,
                    extra: { purpose: "tool", businessAuthenticated: false },
                })
            ).status,
            401,
        );
        assert.equal(businessCalls, 1);
    } finally {
        await business?.close();
        await management?.close();
        await app.close();
    }
});
