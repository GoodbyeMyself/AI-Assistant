/** 验证personal连接的行为与边界。 */

import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { McpConnectionService } from "../../apps/agent-server/dist/modules/mcp/connection-service.js";
import { MemoryMcpConnectionRepository } from "../../apps/agent-server/dist/modules/mcp/connection-repository.js";
import { PersonalMcpConnections } from "../../apps/agent-server/dist/modules/mcp/personal-connections.js";
import { createApiHandler } from "../../apps/agent-server/dist/http/api.js";

const alice = {
    id: "alice",
    tenantId: "tenant",
    displayName: "Alice",
    authorizationRef: "platform-account:test",
    permissionScopes: [],
    authorizedObjectIds: [],
};
const bob = { ...alice, id: "bob" };

/** 提供输入。 */
const input = (revision = 0) => ({
    revision,
    serverId: "my-mcp",
    name: "Personal MCP",
    endpoint: "https://mcp.example.com/mcp",
    authProfileId: "personal-token",
    token: "fake-personal-token",
});
const tools = [
    {
        name: "read_item",
        description: "Mock",
        schemaDigest: "a".repeat(64),
        riskLevel: "read",
        inputSchema: { type: "object", properties: {} },
        outputSchema: { type: "object", properties: {} },
    },
];

test("Mock: owner manages, tests and approves personal MCP; token never reaches DTO or another actor", async () => {
    const service = new McpConnectionService(
        new MemoryMcpConnectionRepository(),
        {},
        () => undefined,
        async (config) => {
            assert.equal(await config.readCredential("my-mcp"), "fake-personal-token");
            return tools;
        },
        undefined,
        undefined,
        { tenantId: alice.tenantId, userId: alice.id, prefix: "p_alice_" },
    );
    await service.initialize();
    const saved = await service.save(input(), alice);
    assert.equal(saved.connections[0].enabled, false);
    assert.equal(saved.connections[0].tokenConfigured, true);
    assert.ok(!JSON.stringify(saved).includes("fake-personal-token"));
    assert.throws(() => service.list(bob), { code: "FORBIDDEN" });
    await assert.rejects(service.save(input(1), bob, "my-mcp"), { code: "FORBIDDEN" });
    await assert.rejects(service.setEnabled("my-mcp", { revision: 1, enabled: true }, alice));
    const discovery = await service.test("my-mcp", { revision: 1 }, alice);
    await assert.rejects(
        service.approve(
            "my-mcp",
            { revision: 1, discoveryId: discovery.discoveryId, toolNames: ["read_item"] },
            bob,
        ),
        { code: "FORBIDDEN" },
    );
    const approved = await service.approve(
        "my-mcp",
        { revision: 1, discoveryId: discovery.discoveryId, toolNames: ["read_item"] },
        alice,
    );
    assert.equal(approved.connections[0].enabled, true);
    const runtime = service.runtimeConfiguration();
    assert.equal(runtime.servers[0].serverId, "p_alice_my-mcp");
    await assert.rejects(
        runtime.readCredential("p_alice_my-mcp", { principalId: bob.id, tenantId: bob.tenantId }),
        { code: "FORBIDDEN" },
    );
    const edit = input(2);
    delete edit.token;
    const renamed = await service.save({ ...edit, name: "Renamed" }, alice, "my-mcp");
    assert.equal(renamed.connections[0].enabled, true);
    await assert.rejects(
        service.save(
            { ...edit, revision: 3, endpoint: "https://another.example.com/mcp" },
            alice,
            "my-mcp",
        ),
    );
    const changed = await service.save(
        { ...input(3), token: "replacement-token" },
        alice,
        "my-mcp",
    );
    assert.equal(changed.connections[0].enabled, false);
    assert.deepEqual(changed.connections[0].approvals, []);
    await assert.rejects(runtime.readCredential("p_alice_my-mcp"), { code: "MCP_AUTH_REQUIRED" });
    await assert.rejects(
        service.save({ ...input(4), endpoint: "http://127.0.0.1/mcp" }, alice, "my-mcp"),
    );
    await assert.rejects(
        service.save({ ...input(4), authProfileId: "deployment-secret" }, alice, "my-mcp"),
    );
});

test("HTTP Mock: personal registry is independent, cannot accept owner injection or alter shared registry", async () => {
    const personal = new PersonalMcpConnections({
        MODEL_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    });
    await personal.initialize();
    const shared = new McpConnectionService(
        new MemoryMcpConnectionRepository(),
        {},
        () => undefined,
    );
    await shared.initialize();
    const handler = createApiHandler({
        identity: { authenticate: async () => alice },
        service: {},
        mcpManagement: shared,
        personalMcp: personal,
    });

    /** 请求当前状态。 */
    const request = (path, method = "GET", body) =>
        handler(
            new Request(`http://localhost/api/v1${path}`, {
                method,
                headers: { "content-type": "application/json" },
                ...(body ? { body: JSON.stringify(body) } : {}),
            }),
        );
    try {
        assert.equal((await request("/mcp/connections")).status, 403);
        assert.equal((await request("/mcp/personal/connections", "POST", input())).status, 201);
        assert.equal(
            (await request("/mcp/personal/connections", "POST", { ...input(1), userId: bob.id }))
                .status,
            400,
        );
        assert.equal((await personal.forUser(bob)).list(bob).connections.length, 0);
        assert.equal((await personal.forUser(alice)).list(alice).connections.length, 1);
        const listed = await (await request("/mcp/personal/connections")).json();
        assert.ok(!JSON.stringify(listed).includes("fake-personal-token"));
        assert.equal(
            shared.list({ ...alice, permissionScopes: ["platform:admin"] }).connections.length,
            0,
        );
    } finally {
        await personal.close();
    }
});

test("Mock SQL: personal credentials persist encrypted, enforce revisions and reject owner/cipher swaps", async () => {
    const rows = new Map();

    /** 提供键。 */
    const key = (values) => JSON.stringify(values.slice(0, 2));

    /** 提供查询。 */
    const query = async (sql, values = []) => {
        if (sql.startsWith("SELECT tenant_id,user_id")) return { rows: [...rows.values()] };
        if (sql.startsWith("SELECT credential")) {
            const row = rows.get(key(values));
            return { rows: row ? [row] : [] };
        }
        if (
            sql.startsWith("INSERT INTO assistant.personal_mcp_configuration") ||
            sql.startsWith("UPDATE assistant.personal_mcp_configuration")
        ) {
            const current = rows.get(key(values));
            if (current && current.revision !== values[4]) return { rowCount: 0, rows: [] };
            rows.set(key(values), {
                tenant_id: values[0],
                user_id: values[1],
                revision: values[2],
                credential: values[3],
            });
        }
        return { rowCount: 1, rows: [] };
    };
    const pool = {
        query,
        connect: async () => ({
            query,

            /** 释放当前状态。 */
            release() {},
        }),
    };
    const environment = { MODEL_ENCRYPTION_KEY: randomBytes(32).toString("hex") };
    const first = new PersonalMcpConnections(environment, pool);
    const second = new PersonalMcpConnections(environment, pool);
    try {
        await first.initialize();
        await (await first.forUser(alice)).save(input(), alice);
        assert.ok(!JSON.stringify([...rows.values()]).includes("fake-personal-token"));
        await second.initialize();
        assert.equal(
            (await second.forUser(alice)).list(alice).connections[0].tokenConfigured,
            true,
        );
        const stale = await first.forUser(alice);
        const fresh = await second.forUser(alice);
        const edit = input(1);
        delete edit.token;
        await fresh.save({ ...edit, name: "Changed" }, alice, "my-mcp");
        await assert.rejects(stale.save({ ...edit, name: "Stale" }, alice, "my-mcp"), {
            code: "MCP_CONFIGURATION_CONFLICT",
        });
        const aliceRow = rows.get(key([alice.tenantId, alice.id]));
        rows.set(key([bob.tenantId, bob.id]), {
            ...aliceRow,
            tenant_id: bob.tenantId,
            user_id: bob.id,
        });
        const wrongOwner = new PersonalMcpConnections(environment, pool);
        try {
            await assert.rejects(wrongOwner.initialize());
        } finally {
            await wrongOwner.close();
        }
    } finally {
        await first.close();
        await second.close();
    }
});
