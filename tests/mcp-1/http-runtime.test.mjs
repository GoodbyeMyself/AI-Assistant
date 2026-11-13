/** 验证HTTP运行时的行为与边界。 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { McpConnectionService } from "../../apps/agent-server/dist/modules/mcp/connection-service.js";
import { MemoryMcpConnectionRepository } from "../../apps/agent-server/dist/modules/mcp/connection-repository.js";
import {
    connectApprovedHttpMcps,
    readHttpMcpDeploymentConfig,
} from "../../apps/agent-server/dist/index.js";
import {
    connectApprovedHttpMcp,
    createRestrictedMcpFetch,
    discoverMcpTools,
    validateHttpMcpEndpoint,
    MCP_QUERY_EVIDENCE_ARTIFACT,
} from "../../packages/mcp-client-runtime/dist/index.js";

test("HTTP endpoint governance rejects plaintext defaults, credentials and unapproved hosts", () => {
    const base = {
        serverId: "test-http",
        endpoint: "https://example.com/mcp",
        allowedHosts: ["example.com"],
    };
    assert.equal(validateHttpMcpEndpoint(base).hostname, "example.com");
    for (const endpoint of [
        "http://example.com/mcp",
        "https://user:secret@example.com/mcp",
        "https://other.example/mcp",
        "https://example.com/mcp?token=secret",
    ])
        assert.throws(() => validateHttpMcpEndpoint({ ...base, endpoint }));
    assert.deepEqual(readHttpMcpDeploymentConfig({ MCP_HTTP_SERVERS: "[]" }).servers, []);
    const normal = readHttpMcpDeploymentConfig({
        MCP_HTTP_SERVERS: JSON.stringify([
            {
                ...base,
                authentication: "current-user",
                approvals: [],
            },
        ]),
    });
    assert.equal(normal.secret, "");
    assert.equal(normal.servers[0].authentication, "current-user");
});

test("remote connection configuration does not require a local demo issuer", () => {
    const base = {
        serverId: "remote-mcp",
        endpoint: "https://mcp.example.com/mcp",
        allowedHosts: ["mcp.example.com"],
        approvals: [],
    };
    for (const authentication of ["none", "bearer", "current-user"]) {
        const connection = {
            ...base,
            authentication,
            ...(authentication === "bearer" ? { bearerTokenEnv: "TEST_MCP_TOKEN" } : {}),
            ...(authentication === "current-user"
                ? { discoveryTokenEnv: "TEST_DISCOVERY_TOKEN" }
                : {}),
        };
        assert.equal(
            readHttpMcpDeploymentConfig({ MCP_HTTP_SERVERS: JSON.stringify([connection]) }).servers
                .length,
            1,
        );
    }
    assert.throws(
        () =>
            readHttpMcpDeploymentConfig({
                MCP_HTTP_SERVERS: JSON.stringify([{ ...base, authentication: "bearer" }]),
            }),
        /environment credential reference/,
    );
    assert.throws(
        () =>
            readHttpMcpDeploymentConfig({
                MCP_HTTP_SERVERS: JSON.stringify([{ ...base, authentication: "local-delegation" }]),
            }),
        /ASSISTANT_LOCAL_DEMO/,
    );
});

test("public, bearer and current-user MCP credentials stay isolated through discovery, calls and evidence", async () => {
    const previous = process.env.TEST_DYNAMIC_MCP_TOKEN;
    process.env.TEST_DYNAMIC_MCP_TOKEN = "fixture-only-service-token";
    const received = [];
    const definition = {
        name: "read_status",
        description: "Read public status",
        inputSchema: { type: "object", properties: {} },
        outputSchema: { type: "object", properties: { ok: { type: "boolean" } } },
        annotations: { readOnlyHint: true, destructiveHint: false },
        _meta: {
            "com.deep-agents.platform/governance": { protocolVersion: "1", riskLevel: "read" },
        },
    };
    const server = createServer(async (request, response) => {
        if (request.method !== "POST") {
            response.writeHead(405).end();
            return;
        }
        let raw = "";
        for await (const chunk of request) raw += chunk;
        const message = JSON.parse(raw);
        if (message.id === undefined) {
            response.writeHead(202).end();
            return;
        }
        received.push({ method: message.method, authorization: request.headers.authorization });
        const result =
            message.method === "initialize"
                ? {
                      protocolVersion: message.params.protocolVersion,
                      capabilities: { tools: {} },
                      serverInfo: { name: "fixture", version: "1" },
                  }
                : message.method === "tools/list"
                  ? { tools: [definition] }
                  : { content: [], structuredContent: { ok: true } };
        response
            .writeHead(200, { "content-type": "application/json" })
            .end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
        const [candidate] = await discoverMcpTools(
            { listTools: async () => ({ tools: [definition] }) },
            { serverId: "remote-mcp" },
        );
        for (const authentication of ["none", "bearer", "stored-current-user-ticket"]) {
            received.length = 0;
            const port = server.address().port;
            const connection = {
                serverId: "remote-mcp",
                endpoint: `http://127.0.0.1:${port}/mcp`,
                allowedHosts: [`127.0.0.1:${port}`],
                localDemoHttp: true,
                authentication:
                    authentication === "stored-current-user-ticket"
                        ? "current-user"
                        : authentication,
                ...(authentication === "bearer"
                    ? { bearerTokenEnv: "TEST_DYNAMIC_MCP_TOKEN" }
                    : {}),
                approvals: [
                    {
                        toolName: definition.name,
                        schemaDigest: candidate.schemaDigest,
                        riskLevel: "read",
                    },
                ],
            };
            if (authentication === "stored-current-user-ticket")
                connection.discoveryTokenEnv = "TEST_MANAGEMENT_TOKEN";
            let config = readHttpMcpDeploymentConfig({
                ASSISTANT_LOCAL_DEMO: "true",
                MCP_HTTP_SERVERS: JSON.stringify([connection]),
            });
            if (authentication === "stored-current-user-ticket") {
                // 旧部署票证只作为迁移输入，运行和发现都不能复用它。
                const repository = new MemoryMcpConnectionRepository();
                const initialize = repository.initialize.bind(repository);
                repository.initialize = async (seed) => ({
                    ...(await initialize(seed)),
                    tokens: { [connection.serverId]: "fixture-only-legacy-ticket" },
                });
                const manager = new McpConnectionService(
                    repository,
                    {
                        ASSISTANT_LOCAL_DEMO: "true",
                        TEST_MANAGEMENT_TOKEN: "fixture-only-management-token".repeat(2),
                    },
                    () => config,
                );
                await manager.initialize();
                const admin = {
                    id: "admin",
                    tenantId: "tenant",
                    displayName: "Admin",
                    authorizationRef: "test-only",
                    authorizedObjectIds: [],
                    permissionScopes: ["platform:admin"],
                };
                const review = await manager.test(connection.serverId, { revision: 0 }, admin);
                await manager.approve(
                    connection.serverId,
                    { revision: 0, discoveryId: review.discoveryId, toolNames: [definition.name] },
                    admin,
                );
                config = manager.runtimeConfiguration();
                assert.equal(config.servers[0].authentication, "current-user");
                assert.ok(
                    received.every(
                        (item) =>
                            item.authorization ===
                            "Bearer " + "fixture-only-management-token".repeat(2),
                    ),
                );
                received.length = 0;
                // 模拟运行配置独立供给管理凭据，viewer 票证只供业务调用。
                config = {
                    ...config,
                    readManagementCredential: async () => "fixture-only-management-token".repeat(2),
                };
            }
            let rejectDispatch = false;
            const runtime = await connectApprovedHttpMcps(
                config,
                async (context) => {
                    assert.equal(authentication, "stored-current-user-ticket");
                    assert.equal(context.principalId, "viewer");
                    return "fixture-only-viewer-personal-token";
                },
                {
                    auditDispatch: () =>
                        rejectDispatch
                            ? Promise.reject(new Error("Fixture dispatch storage unavailable."))
                            : Promise.resolve(undefined),
                },
            );
            try {
                const context = {
                    principalId: "viewer",
                    tenantId: "tenant",
                    runId: randomUUID(),
                    sessionId: randomUUID(),
                };
                const output = await runtime.tools[0].invoke({}, { context });
                assert.match(output, /\[\[evidence:mcp_[a-f0-9-]+\]\]/);
                assert.deepEqual(JSON.parse(output.split("\n").at(-1)), { ok: true });
                const receipt = await runtime.tools[0].invoke(
                    { type: "tool_call", name: runtime.tools[0].name, args: {}, id: randomUUID() },
                    { context },
                );
                const query = receipt.artifact[MCP_QUERY_EVIDENCE_ARTIFACT].evidence.query;
                assert.deepEqual(
                    await runtime.resolveEvidence(query, {
                        id: context.principalId,
                        tenantId: context.tenantId,
                        displayName: "Viewer",
                        authorizationRef: "platform-account:test-only",
                        permissionScopes: [],
                        authorizedObjectIds: [],
                    }),
                    { ok: true },
                );
                // 派发失败时允许验证元数据，但工具与 Evidence 均不得送出实际业务调用。
                const callsBeforeFailure = received.filter(
                    (item) => item.method === "tools/call",
                ).length;
                rejectDispatch = true;
                await assert.rejects(runtime.tools[0].invoke({}, { context }));
                await assert.rejects(
                    runtime.resolveEvidence(query, {
                        id: context.principalId,
                        tenantId: context.tenantId,
                        displayName: "Viewer",
                        authorizationRef: "platform-account:test-only",
                        permissionScopes: [],
                        authorizedObjectIds: [],
                    }),
                );
                assert.equal(
                    received.filter((item) => item.method === "tools/call").length,
                    callsBeforeFailure,
                );
                assert.ok(received.some((item) => item.method === "tools/call"));
                for (const item of received) {
                    if (authentication === "stored-current-user-ticket") {
                        if (item.method === "tools/list")
                            assert.equal(
                                item.authorization,
                                "Bearer " + "fixture-only-management-token".repeat(2),
                            );
                        else if (item.method === "tools/call")
                            assert.equal(
                                item.authorization,
                                "Bearer fixture-only-viewer-personal-token",
                            );
                        else
                            assert.ok(
                                [
                                    "Bearer " + "fixture-only-management-token".repeat(2),
                                    "Bearer fixture-only-viewer-personal-token",
                                ].includes(item.authorization),
                            );
                    } else {
                        assert.equal(
                            item.authorization,
                            authentication === "none"
                                ? undefined
                                : "Bearer fixture-only-service-token",
                        );
                    }
                }
                assert.equal(
                    JSON.stringify(runtime.serverStatuses).includes("fixture-only-service-token"),
                    false,
                );
            } finally {
                await runtime.close();
            }
        }
    } finally {
        if (previous === undefined) delete process.env.TEST_DYNAMIC_MCP_TOKEN;
        else process.env.TEST_DYNAMIC_MCP_TOKEN = previous;
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
});

test("HTTP MCP uses signed per-principal requests, rechecks Schema and never follows redirects", async () => {
    const calls = [];
    let drift = false;
    const tool = {
        name: "read_item",
        description: "Read a test item",
        inputSchema: { type: "object", properties: {} },
        outputSchema: { type: "object", properties: { status: { type: "string" } } },
        annotations: { readOnlyHint: true, destructiveHint: false },
        _meta: {
            "com.deep-agents.platform/governance": { protocolVersion: "1", riskLevel: "read" },
        },
    };
    const server = createServer(async (request, response) => {
        if (request.url === "/redirect") {
            response.writeHead(302, { location: "http://169.254.169.254/" });
            response.end();
            return;
        }
        if (request.method !== "POST") {
            response.writeHead(405);
            response.end();
            return;
        }
        let body = "";
        for await (const chunk of request) body += chunk;
        const message = JSON.parse(body);
        if (message.id === undefined) {
            response.writeHead(202);
            response.end();
            return;
        }
        const encoded = request.headers.authorization?.split(" ")[1]?.split(".")[1];
        const claims = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
        let result;
        if (message.method === "initialize")
            result = {
                protocolVersion: message.params.protocolVersion,
                capabilities: { tools: {} },
                serverInfo: { name: "fixture", version: "1" },
            };
        else if (message.method === "tools/list")
            result = {
                tools: [
                    drift
                        ? {
                              ...tool,
                              inputSchema: {
                                  type: "object",
                                  properties: { changed: { type: "string" } },
                              },
                          }
                        : tool,
                    { ...tool, name: "new_unapproved_tool" },
                ],
            };
        else if (message.method === "tools/call") {
            calls.push({ claims, arguments: message.params.arguments });
            result = { content: [], structuredContent: { status: "success" } };
        } else {
            response.writeHead(400);
            response.end();
            return;
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const endpoint = {
        serverId: "test-http",
        endpoint: `http://127.0.0.1:${port}/mcp`,
        allowedHosts: [`127.0.0.1:${port}`],
        localDemoHttp: true,
    };
    try {
        const [candidate] = await discoverMcpTools(
            { listTools: async () => ({ tools: [tool] }) },
            { serverId: endpoint.serverId },
        );
        const config = readHttpMcpDeploymentConfig({
            ASSISTANT_LOCAL_DEMO: "true",
            MCP_DELEGATION_SECRET: "x".repeat(64),
            MCP_HTTP_SERVERS: JSON.stringify([
                {
                    ...endpoint,
                    authentication: "local-delegation",
                    approvals: [
                        {
                            toolName: tool.name,
                            schemaDigest: candidate.schemaDigest,
                            riskLevel: "read",
                        },
                    ],
                },
            ]),
        });
        const runtime = await connectApprovedHttpMcps(config);
        try {
            assert.equal(runtime.tools.length, 1, "unapproved tools must remain invisible");
            const context = {
                principalId: "user-one",
                tenantId: "tenant-one",
                runId: randomUUID(),
                sessionId: randomUUID(),
            };
            const first = await runtime.tools[0].invoke({}, { context });
            assert.equal(JSON.parse(first.split("\n").at(-1)).status, "success");
            const second = await runtime.tools[0].invoke(
                {},
                { context: { ...context, principalId: "user-two" } },
            );
            assert.equal(JSON.parse(second.split("\n").at(-1)).status, "success");
            assert.deepEqual(
                calls.map((call) => call.claims.sub),
                ["user-one", "user-two"],
            );
            assert.ok(
                calls.every(
                    (call) =>
                        call.claims.aud === "test-http" &&
                        call.claims.purpose === "tool" &&
                        call.claims.exp - call.claims.iat === 60,
                ),
            );
            assert.deepEqual(calls[0].arguments, {});
            const evidenceQuery = {
                serverId: endpoint.serverId,
                toolName: tool.name,
                schemaDigest: candidate.schemaDigest,
                arguments: {},
                resultDigest: "a".repeat(64),
            };
            const principal = {
                id: "current-viewer",
                tenantId: "tenant-one",
                displayName: "Viewer",
                authorizationRef: "mock-auth:viewer",
                permissionScopes: [],
                authorizedObjectIds: [],
            };
            assert.equal(
                (await runtime.resolveEvidence(evidenceQuery, principal)).status,
                "success",
            );
            assert.equal(calls.at(-1).claims.sub, "current-viewer");
            await assert.rejects(
                runtime.resolveEvidence(
                    { ...evidenceQuery, toolName: "unapproved_delete" },
                    principal,
                ),
            );
            await assert.rejects(() => runtime.tools[0].invoke({}));
            drift = true;
            await assert.rejects(runtime.resolveEvidence(evidenceQuery, principal));
            await assert.rejects(() => runtime.tools[0].invoke({}, { context }));
            assert.equal(calls.length, 3);
        } finally {
            await runtime.close();
        }
        const fetch = createRestrictedMcpFetch({
            ...endpoint,
            endpoint: `http://127.0.0.1:${port}/redirect`,
        });
        await assert.rejects(() => fetch(`http://127.0.0.1:${port}/redirect`), /redirects/);
        await assert.rejects(() => fetch("http://169.254.169.254/"), /approved endpoint/);
    } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
});

test("page-managed MCP rejects loopback, link-local and plaintext public targets", async () => {
    for (const host of ["127.0.0.1", "[::1]", "169.254.169.254", "8.8.8.8"]) {
        const endpoint = `http://${host}/mcp`;
        const fetch = createRestrictedMcpFetch({
            serverId: "managed-mcp",
            endpoint,
            allowedHosts: [host],
            managedNetwork: true,
        });
        await assert.rejects(() => fetch(endpoint), /approved network scope/);
    }
});

test("HTTP 401 prompts renewal only on the personal credential channel", async (t) => {
    const server = createServer((_request, response) => {
        response.writeHead(401).end();
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();
    const endpoint = {
        serverId: "test-http",
        endpoint: `http://127.0.0.1:${port}/mcp`,
        allowedHosts: [`127.0.0.1:${port}`],
        localDemoHttp: true,
    };
    const token = async () => "fixture";
    await assert.rejects(connectApprovedHttpMcp(endpoint, token, { personalCredential: true }), {
        code: "MCP_AUTH_REQUIRED",
    });
    await assert.rejects(connectApprovedHttpMcp(endpoint, token), /MCP HTTP connection failed/);
});
