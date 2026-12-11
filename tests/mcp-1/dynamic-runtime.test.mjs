/** 验证dynamic运行时的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { DynamicMcpRuntime } from "../../apps/agent-server/dist/composition/dynamic-mcp-runtime.js";
import { createAgentApplication } from "../../apps/agent-server/dist/composition/create-application.js";
import { BudgetedFakeStreamingChatModel as FakeStreamingChatModel } from "../helpers/budgeted-model.mjs";
import { AIMessage } from "@langchain/core/messages";

/** 提供服务端。 */
const server = (serverId, enabled = true) => ({
    serverId,
    enabled,
    endpoint: `https://${serverId}.example/mcp`,
    allowedHosts: [`${serverId}.example`],
    localDemoHttp: false,
    authentication: "current-user",
    approvals: [],
});

/** 提供配置。 */
const config = (servers) => ({ secret: "test-only-".repeat(10), servers });

/** 提供运行时。 */
const runtime = (id) => ({
    tools: [{ name: `mcp_${id}_read` }],
    serverStatuses: [{ serverId: id, status: "ready" }],
    toolStatuses: [{ serverId: id, name: "read", schemaDigest: "a".repeat(64), riskLevel: "read" }],
    close: async () => {},
    resolveEvidence: async () => ({ id }),
});

test("management discovery is independent of personal credentials and invocation remains owner-scoped", async () => {
    const alice = { id: "alice", tenantId: "tenant", authorizationRef: "session-a" };
    const bob = { id: "bob", tenantId: "tenant", authorizationRef: "session-b" };
    const discovered = [];
    let invokeCredentials;
    const host = new DynamicMcpRuntime(
        () => ({
            secret: "",
            servers: [server("business")],
            readManagementCredential: async () => "fixture-management-token",
        }),
        async (context) => {
            if (context.principalId === "bob") throw Error("No business grant");
            return `fixture-token-${context.principalId}`;
        },
        async (cfg, credentials) => {
            const token = await cfg.readManagementCredential("business");
            discovered.push(token);
            invokeCredentials = credentials;
            return runtime("business");
        },
    );
    assert.equal((await host.snapshot(undefined, bob)).tools.length, 1);
    assert.equal((await host.snapshot(undefined, alice)).tools.length, 1);
    assert.deepEqual(discovered, ["fixture-management-token", "fixture-management-token"]);
    assert.equal(host.serverStatusesFor(bob)[0].status, "ready");
    assert.equal(host.serverStatusesFor(alice)[0].status, "ready");
    assert.equal(
        await invokeCredentials({ principalId: "alice", tenantId: "tenant", serverId: "business" }),
        "fixture-token-alice",
    );
    await assert.rejects(
        invokeCredentials({ principalId: "bob", tenantId: "tenant", serverId: "business" }),
        /owner mismatch/,
    );
    await host.close();
    await assert.rejects(host.snapshot(undefined, alice), /closed/);
});

test("snapshot without business grants still loads Skills from approved connections", async () => {
    const alice = { id: "alice", tenantId: "tenant", authorizationRef: "session-a" };
    const loadedFor = [];
    const skillServer = {
        ...server("business"),
        skillApproval: { catalogDigest: "a".repeat(64) },
    };
    const host = new DynamicMcpRuntime(
        () => ({
            secret: "",
            servers: [skillServer],
            readManagementCredential: async () => "fixture-management-token",
        }),
        async () => "fixture-token",
        async () => ({
            ...runtime("business"),
            loadSkills: async (principal) => {
                loadedFor.push(principal.id);
                return [
                    {
                        name: "guide",
                        description: "fixture skill",
                        files: [],
                        requiredToolNames: [],
                    },
                    { name: "query-guide", files: [], requiredToolNames: ["mcp_business_read"] },
                ];
            },
        }),
    );

    // 缺少本人业务票证时工具被授权快照过滤，但已批准静态资料的说明 Skill 不能随之消失。
    const snapshot = await host.snapshot([], alice);
    assert.equal(snapshot.tools.length, 0);
    const skills = await snapshot.loadSkills(alice);
    assert.deepEqual(loadedFor, ["alice"]);
    assert.equal(skills.length, 1);
    await host.close();
    await assert.rejects(host.snapshot(undefined, alice), /closed/);
});

test("construction and status do not connect; one offline MCP does not block healthy MCPs", async () => {
    let calls = 0;
    const host = new DynamicMcpRuntime(
        () => config([server("offline"), server("online")]),
        undefined,
        async (cfg) => {
            calls++;
            if (cfg.servers[0].serverId === "offline") throw Error("Unreachable");
            return runtime("online");
        },
    );
    assert.equal(calls, 0);
    assert.equal(host.serverStatuses.length, 2);
    assert.equal(calls, 0);
    const snapshot = await host.snapshot();
    assert.equal(snapshot.tools.length, 1);
    assert.equal(host.serverStatuses.find((s) => s.serverId === "offline").status, "unavailable");
    assert.equal(host.serverStatuses.find((s) => s.serverId === "online").status, "ready");
    await host.close();
});

test("offline MCP reconnects on a later request, with bounded cooldown rather than a retry loop", async () => {
    let now = 1000,
        online = false,
        calls = 0;
    const host = new DynamicMcpRuntime(
        () => config([server("recovering")]),
        undefined,
        async () => {
            calls++;
            if (!online) throw Error("Offline");
            return runtime("recovering");
        },
        () => now,
    );
    assert.equal((await host.snapshot()).tools.length, 0);
    online = true;
    assert.equal((await host.snapshot()).tools.length, 0);
    assert.equal(calls, 1);
    now += 5001;
    assert.equal((await host.snapshot()).tools.length, 1);
    assert.equal(calls, 2);
    await host.close();
});

test("config enable/disable/replacement changes snapshots; old bound tools fail closed", async () => {
    let current = config([server("first")]);
    let guard;
    const host = new DynamicMcpRuntime(
        () => current,
        undefined,
        async (cfg, _credentials, hooks) => {
            guard = hooks.assertCurrent;
            return runtime(cfg.servers[0].serverId);
        },
    );
    const first = await host.snapshot();
    guard();
    current = config([server("first", false)]);
    assert.throws(() => guard(), /configuration changed/);
    const disabled = await host.snapshot();
    assert.equal(disabled.tools.length, 0);
    assert.notEqual(disabled.version, first.version);
    current = config([server("second")]);
    assert.equal((await host.snapshot()).tools[0].name, "mcp_second_read");
    await assert.rejects(host.resolveEvidence({ serverId: "first" }, {}));
    await host.close();
});

test("empty or invalid configuration never grants stale tools", async () => {
    let invalid = false;
    const host = new DynamicMcpRuntime(() => {
        if (invalid) throw Error("sensitive invalid configuration");
        return undefined;
    });
    assert.deepEqual((await host.snapshot()).tools, []);
    invalid = true;
    assert.equal(host.serverStatuses[0].status, "invalid");
    assert.equal(JSON.stringify(host.serverStatuses).includes("sensitive"), false);
    assert.deepEqual((await host.snapshot()).tools, []);
    await host.close();
});

test("a connection finishing after config revocation is not published", async () => {
    let current = config([server("late")]);
    let finish;
    let closed = 0;
    const host = new DynamicMcpRuntime(
        () => current,
        undefined,
        () =>
            new Promise((resolve) => {
                finish = resolve;
            }),
    );
    const pending = host.snapshot();
    current = config([]);
    assert.deepEqual(host.serverStatuses, []);
    finish({
        ...runtime("late"),
        close: async () => {
            closed++;
        },
    });
    await assert.rejects(pending, /configuration changed/);
    assert.deepEqual((await host.snapshot()).tools, []);
    await host.close();
    assert.equal(closed, 1);
});

test("invalid configuration revokes old guards even when the same configuration is restored", async () => {
    let invalid = false;
    const guards = [];
    const host = new DynamicMcpRuntime(
        () => {
            if (invalid) throw Error("Invalid JSON");
            return config([server("recovering")]);
        },
        undefined,
        async (_cfg, _credentials, hooks) => {
            guards.push(hooks.assertCurrent);
            return runtime("recovering");
        },
    );
    await host.snapshot();
    invalid = true;
    assert.equal((await host.snapshot()).tools.length, 0);
    invalid = false;
    await host.snapshot();
    assert.throws(guards[0], /configuration changed/);
    assert.doesNotThrow(guards[1]);
    await host.close();
});

test("concurrent requests share discovery, and expired snapshots refresh once", async () => {
    let calls = 0,
        now = 1000,
        finish;
    const host = new DynamicMcpRuntime(
        () => config([server("shared")]),
        undefined,
        async () => {
            calls++;
            if (calls === 1)
                await new Promise((resolve) => {
                    finish = resolve;
                });
            return runtime("shared");
        },
        () => now,
    );
    const first = host.snapshot();
    const second = host.snapshot();
    assert.equal(calls, 1);
    finish();
    await Promise.all([first, second]);
    await host.snapshot();
    assert.equal(calls, 1);
    now += 30001;
    await Promise.all([host.snapshot(), host.snapshot()]);
    assert.equal(calls, 2);
    await host.close();
});

test("official Deep Agents platform boots without connecting and can run while MCP is offline", async () => {
    let calls = 0;
    const host = new DynamicMcpRuntime(
        () => config([server("offline")]),
        undefined,
        async () => {
            calls++;
            throw Error("Offline");
        },
    );
    const app = await createAgentApplication({
        model: new FakeStreamingChatModel({ responses: [new AIMessage("平台独立运行。")] }),
        dynamicMcp: host,
        resolveMcpEvidence: host.resolveEvidence,
    });
    const principal = {
        id: "viewer",
        tenantId: "tenant",
        displayName: "Viewer",
        authorizationRef: "mock-auth:viewer",
        permissionScopes: [],
        authorizedObjectIds: [],
    };
    try {
        assert.equal(calls, 0);
        assert.equal(
            (await app.handler(new Request("http://localhost/api/v1/openapi.json"))).status,
            200,
        );
        const session = await app.store.createSession(
            principal,
            "standalone",
            "Independent platform",
        );
        const snapshotId = crypto.randomUUID();
        await app.store.saveSnapshot({
            id: snapshotId,
            version: 1,
            ownerId: principal.id,
            tenantId: principal.tenantId,
            mode: "standalone",
            capturedAt: new Date().toISOString(),
            context: {
                user: { id: principal.id, displayName: principal.displayName },
                permissions: { scopes: [] },
            },
        });
        const run = await app.service.createRun(
            session.id,
            { message: "你好", contextSnapshotId: snapshotId, clientRequestId: "offline-chat" },
            principal,
        );
        await app.runner.wait(run.id);
        const finished = await app.store.requireRun(run.id, principal);
        assert.equal(
            finished.status,
            "completed",
            `Run failure: ${finished.errorCode ?? "unknown"}`,
        );
        const answer = (await app.store.listMessages(session.id, principal)).find(
            (message) => message.role === "assistant",
        );
        assert.equal(answer?.content, "平台独立运行。");
        assert.match(
            (await app.store.requireRun(run.id, principal)).mcpConfigVersion,
            /^[a-f0-9]{64}$/,
        );
        assert.equal(calls, 1);
        // A persisted approval from a different connection snapshot may not resume after configuration changes.
        const original = await app.store.createRun({
            principal,
            sessionId: session.id,
            contextSnapshotId: snapshotId,
            clientRequestId: "pending-original",
            message: "write",
        });
        await app.store.setRunMcpConfigVersion(original.run.id, "previous-revision");
        await app.store.registerInterrupts(original.run.id, [
            { id: "approve-write", reason: "mcp_business_write", message: "Approve?" },
        ]);
        await app.store.finishRun(original.run.id, "interrupted", { interrupts: [] });
        const resumed = await app.service.resumeRun(
            original.run.id,
            {
                interruptId: "approve-write",
                status: "resolved",
                payload: { approved: true },
                clientRequestId: "resume-after-change",
            },
            principal,
        );
        await app.runner.wait(resumed.id);
        assert.equal(
            (await app.store.requireRun(resumed.id, principal)).errorCode,
            "MCP_CONFIGURATION_CHANGED",
        );
    } finally {
        await app.dispose();
        await host.close();
    }
});

test("principal capacity retires idle snapshots and keeps active snapshots usable", async (t) => {
    let nextConnection = 0;
    const closed = [];
    const host = new DynamicMcpRuntime(
        () => config([server("business")]),
        undefined,
        async () => {
            const connection = nextConnection++;
            return {
                ...runtime("business"),
                close: async () => {
                    closed.push(connection);
                },
            };
        },
    );
    t.after(() => host.close());

    const principal = (authorizationRef) => ({ id: "alice", tenantId: "tenant", authorizationRef });
    const snapshots = [];
    for (let index = 0; index < 1000; index++) {
        snapshots.push(await host.snapshot(undefined, principal(String(index))));
    }
    await assert.rejects(
        host.snapshot(undefined, principal("overflow")),
        { code: "MCP_UNAVAILABLE", status: 503 },
    );

    snapshots[1].release();
    snapshots[1].release();
    const replacement = await host.snapshot(undefined, principal("overflow"));
    assert.deepEqual(closed, [1]);
    assert.equal(nextConnection, 1001);

    const stillActive = await host.snapshot(undefined, principal("0"));
    assert.equal(stillActive.tools[0], snapshots[0].tools[0]);
    stillActive.release();
    snapshots[0].release();
    replacement.release();
});
