/** 验证 user-bindings 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mcpTargetFingerprint } from "../../apps/agent-server/dist/modules/mcp/connection-service.js";
import { McpCredentialCipher } from "../../apps/agent-server/dist/modules/mcp/accounts/crypto.js";
import {
    McpAccountBindings,
    bindingScope,
} from "../../apps/agent-server/dist/modules/mcp/accounts/service.js";
import { DynamicMcpRuntime } from "../../apps/agent-server/dist/composition/dynamic-mcp-runtime.js";
import { platformAccountsConfigSchema } from "../../apps/agent-server/dist/modules/identity/accounts/config.js";
import { renameMcpBinding } from "../../scripts/rename-mcp-connection.mjs";

test("maintenance and runtime use the existing target fingerprint serialization", () => {
    const config = {
        serverId: "source",
        endpoint: "https://source.example/mcp",
        authentication: "current-user",
        localDemoHttp: false,
    };
    const entry = { config, authProfileId: "profile-a", bindingId: "binding-a" };
    const expected = createHash("sha256")
        .update(
            JSON.stringify({
                bindingId: "binding-a",
                endpoint: config.endpoint,
                authProfileId: "profile-a",
                authentication: "current-user",
                localDemoHttp: false,
            }),
        )
        .digest("hex");
    assert.equal(mcpTargetFingerprint(entry, config), expected);
    assert.notEqual(
        mcpTargetFingerprint(entry, { ...config, endpoint: "https://destination.example/mcp" }),
        expected,
    );
});

test("connection rename rebinds ciphertext without extending identity, expiry or status", () => {
    const cipher = new McpCredentialCipher("ab".repeat(32));
    const source = {
        tenant_id: "tenant-a",
        user_id: "user-a",
        server_id: "old-server",
        id: "binding-a",
        fingerprint: "old-fingerprint",
        expires_at: "2026-01-01",
        status: "expired",
    };
    const payload = JSON.stringify({
        token: "test-only-token",
        subjectId: "subject-a",
        tenantId: "tenant-a",
    });
    source.credential = cipher.encrypt(bindingScope(source), payload);
    const next = renameMcpBinding(
        source,
        "new-server",
        "old-fingerprint",
        "new-fingerprint",
        cipher,
        bindingScope,
    );
    assert.equal(cipher.decrypt(bindingScope(next), next.credential), payload);
    assert.equal(next.status, "expired");
    assert.equal(next.expires_at, source.expires_at);
    assert.equal(next.fingerprint, "new-fingerprint");
    assert.equal(source.server_id, "old-server");
    assert.throws(() => cipher.decrypt(bindingScope(source), next.credential));
    assert.throws(() =>
        cipher.decrypt(bindingScope({ ...next, user_id: "user-b" }), next.credential),
    );
});

test("connection rename preserves drifted fingerprints and rejects tampered credentials", () => {
    const cipher = new McpCredentialCipher("ab".repeat(32));
    const source = {
        tenant_id: "tenant-a",
        user_id: "user-a",
        server_id: "old-server",
        id: "binding-a",
        fingerprint: "drifted",
        status: "bound",
    };
    source.credential = cipher.encrypt(bindingScope(source), "test-only-token");
    const next = renameMcpBinding(
        source,
        "new-server",
        "expected-old",
        "expected-new",
        cipher,
        bindingScope,
    );
    assert.equal(next.fingerprint, "drifted");
    assert.throws(() =>
        renameMcpBinding(
            { ...source, user_id: "other" },
            "new-server",
            "expected-old",
            "expected-new",
            cipher,
            bindingScope,
        ),
    );
});
const config = platformAccountsConfigSchema.parse({
    tenantId: "platform:test",
    browserOrigins: ["https://assistant.example"],
});

/** 提供服务端。 */
const server = (id) => ({
    serverId: id,
    endpoint: `https://${id}.example/mcp`,
    allowedHosts: [`${id}.example`],
    enabled: true,
    authentication: "current-user",
    localDemoHttp: false,
    approvals: [],
});

test("Mock upstream and SQL: host handoff grants only its approved MCP, survives reload, supersedes manual grants and revalidates expiry", async () => {
    let revoked = false,
        requests = 0;
    const upstream = createServer((req, res) => {
        requests++;
        if (revoked || req.headers.authorization !== "Bearer fake-host-token") {
            res.writeHead(401);
            res.end();
            return;
        }
        res.setHeader("content-type", "application/json");
        res.end(
            JSON.stringify({
                id: "business-user",
                name: "Host User",
                role: "USER",
                status: "ACTIVE",
            }),
        );
    });
    await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${upstream.address().port}`;
    const profile = {
        endpoint: `${origin}/me`,
        allowedOrigin: origin,
        cookieName: "business_token",
        tenantId: "business-a",
        localHttp: true,
        idPath: "id",
        displayNamePath: "name",
        statusPath: "status",
        activeStatus: "ACTIVE",
        browserOrigins: [],
    };
    const settings = platformAccountsConfigSchema.parse({
        tenantId: "platform:test",
        browserOrigins: ["https://assistant.example"],
    });
    let targets = [{ server: server("mcp-a"), fingerprint: "approved-a" }];
    const providers = new Map();
    const rows = new Map(),
        audit = [];

    /** 提供键。 */
    const key = (values) => JSON.stringify(values.slice(0, 3));

    /** 提供查询。 */
    const query = async (sql, values = []) => {
        if (sql.startsWith("INSERT INTO assistant.mcp_account_providers") && providers.size === 0)
            providers.set(values[0], {
                server_id: values[0],
                target_fingerprint: values[1],
                record: JSON.parse(values[2]),
            });
        if (sql.startsWith("SELECT * FROM assistant.mcp_account_providers"))
            return { rows: [...providers.values()] };
        if (sql.startsWith("SELECT 1 FROM assistant.platform_account_sessions"))
            return { rowCount: 1, rows: [] };
        if (sql.startsWith("INSERT INTO assistant.platform_login_attempts"))
            return { rowCount: 1, rows: [{ attempts: 1 }] };
        if (
            sql.startsWith(
                "SELECT * FROM assistant.mcp_user_bindings WHERE tenant_id=$1 AND user_id=$2 AND server_id=$3",
            )
        ) {
            const row = rows.get(key(values));
            return { rows: row ? [row] : [] };
        }
        if (
            sql.startsWith(
                "SELECT * FROM assistant.mcp_user_bindings WHERE tenant_id=$1 AND user_id=$2",
            )
        )
            return {
                rows: [...rows.values()].filter(
                    (r) => r.tenant_id === values[0] && r.user_id === values[1],
                ),
            };
        if (sql.startsWith("SELECT * FROM assistant.mcp_user_bindings WHERE user_id=$1"))
            return { rows: [...rows.values()].filter((r) => r.user_id === values[0]) };
        if (sql.startsWith("SELECT * FROM assistant.mcp_user_bindings"))
            return { rows: [...rows.values()] };
        if (sql.startsWith("INSERT INTO assistant.mcp_user_bindings")) {
            const [tenant_id, user_id, server_id, id, fingerprint, credential, hours] = values;
            rows.set(key(values), {
                tenant_id,
                user_id,
                server_id,
                id,
                fingerprint,
                credential,
                expires_at: new Date(Date.now() + hours * 3600000),
                status: "bound",
            });
        }
        if (sql.startsWith("SELECT 1 FROM assistant.mcp_user_bindings")) {
            const row = rows.get(key(values));
            return {
                rowCount:
                    row?.id === values[3] && row.status === "bound" && row.expires_at > new Date()
                        ? 1
                        : 0,
                rows: [],
            };
        }
        if (sql.startsWith("UPDATE assistant.mcp_user_bindings SET status='expired'"))
            rows.get(key(values)).status = "expired";
        if (sql.startsWith("DELETE FROM assistant.mcp_user_bindings")) {
            const row = rows.get(key(values));
            if (row?.id === values[3]) rows.delete(key(values));
        }
        if (sql.startsWith("INSERT INTO assistant.mcp_binding_audit")) audit.push(sql);
        return { rowCount: 1, rows: [] };
    };
    const pool = { query };
    const cipher = new McpCredentialCipher("a".repeat(64));

    /** 创建当前状态。 */
    const create = () =>
        new McpAccountBindings(
            pool,
            cipher,
            () => targets,
            settings,
            async () => {
                throw Error("must not probe MCP during login");
            },
            profile,
        );
    const user = {
        id: "platform-user:host",
        tenantId: "platform:test",
        displayName: "Host User",
        permissionScopes: [],
        authorizedObjectIds: [],
        authorizationRef: "platform-account:test",
    };
    const business = {
        ...user,
        id: "business-user",
        tenantId: "business-a",
        authorizationRef: "host:verified",
    };
    const context = {
        principalId: user.id,
        tenantId: user.tenantId,
        authorizationRef: user.authorizationRef,
        serverId: "mcp-a",
    };
    try {
        let bindings = create();
        await bindings.setup();
        const persist = await bindings.prepareHostGrants(business, async () => "fake-host-token");
        await persist(pool, user.id);
        assert.equal(rows.size, 1);
        assert.ok(!JSON.stringify([...rows.values()]).includes("fake-host-token"));
        assert.equal((await bindings.list(user)).items[0].authorizationSource, "host");
        const other = { ...user, id: "platform-user:other" };
        assert.equal((await bindings.list(other)).items[0].status, "unbound");
        assert.equal(await bindings.credentialFor(context), "fake-host-token");
        assert.ok(requests >= 2); // Handoff and every credential use recheck the upstream.
        // 停用目标只允许管理员以本人票证审核，不能开放普通调用或 Run。
        const admin = { ...user, permissionScopes: ["platform:admin"] };
        targets[0].server.enabled = false;
        assert.equal(await bindings.discoveryCredentialFor(admin, "mcp-a"), "fake-host-token");
        await assert.rejects(bindings.discoveryCredentialFor(user, "mcp-a"), { code: "FORBIDDEN" });
        await assert.rejects(bindings.discoveryCredentialFor({ ...admin, id: other.id }, "mcp-a"), {
            code: "MCP_AUTH_REQUIRED",
        });
        await assert.rejects(bindings.credentialFor(context), { code: "MCP_AUTH_REQUIRED" });
        assert.deepEqual((await bindings.forRun(admin, "test-disabled-run")).serverIds, []);
        // 普通用户在进入身份校验前即拒绝；管理员可到达真实 IdP 校验和测试探测边界。
        await assert.rejects(
            bindings.bind(
                "mcp-a",
                { mode: "token", token: "fake-host-token" },
                user,
                new Request("https://assistant.example"),
            ),
            { code: "MCP_BINDING_UNAVAILABLE" },
        );
        let adminProbes = 0;
        const bootstrap = new McpAccountBindings(
            pool,
            cipher,
            () => targets,
            settings,
            async () => {
                adminProbes++;
                throw new Error("Explicit test probe rejection; never persist a new credential");
            },
            profile,
        );
        await bootstrap.setup();
        await assert.rejects(
            bootstrap.bind(
                "mcp-a",
                { mode: "token", token: "fake-host-token" },
                admin,
                new Request("https://assistant.example"),
            ),
            { code: "MCP_AUTH_REQUIRED" },
        );
        assert.equal(adminProbes, 1);
        targets[0].server.enabled = true;
        bindings = create();
        await bindings.setup();
        assert.equal(await bindings.credentialFor(context), "fake-host-token");
        targets.push({ server: server("mcp-b"), fingerprint: "unrelated-b" });
        bindings = create();
        await bindings.setup();
        await (
            await bindings.prepareHostGrants(business, async () => "fake-host-token")
        )(pool, user.id);
        assert.equal(rows.size, 1);
        assert.equal(
            (await bindings.list(user)).items.find((r) => r.serverId === "mcp-b").status,
            "configuration-required",
        );
        let stored = [...rows.values()][0];
        const originalFingerprint = stored.fingerprint;
        stored.fingerprint = "test-only-stale-target";
        assert.equal(
            (await bindings.list(user)).items.find((r) => r.serverId === "mcp-a").status,
            "reauthorize",
        );
        stored.fingerprint = originalFingerprint;
        let payload = JSON.parse(cipher.decrypt(bindingScope(stored), stored.credential));
        delete payload.source;
        stored.credential = cipher.encrypt(bindingScope(stored), JSON.stringify(payload));
        const manualId = stored.id;
        await (
            await bindings.prepareHostGrants(business, async () => "fake-host-token")
        )(pool, user.id);
        assert.notEqual([...rows.values()][0].id, manualId);
        stored = [...rows.values()][0];
        payload = JSON.parse(cipher.decrypt(bindingScope(stored), stored.credential));
        assert.equal(payload.source, "host"); // 可信宿主重新进入后优先使用当前业务身份。
        revoked = true;
        await assert.rejects(bindings.credentialFor(context), { code: "MCP_AUTH_REQUIRED" });
        assert.equal(stored.status, "expired");
        await bindings.revokeHostGrants(pool, user.id);
        assert.equal(rows.size, 0);
        assert.ok(audit.length >= 3);
        targets = [{ server: server("mcp-a"), fingerprint: "changed-a" }];
        bindings = create();
        await bindings.setup();
        assert.equal((await bindings.list(user)).items[0].status, "configuration-required");
        await assert.rejects(
            bindings.legacyCredentialFor("mcp-a", async () => "fake-host-token"),
            { code: "MCP_AUTH_REQUIRED" },
        );
        let reads = 0;
        await (
            await bindings.prepareHostGrants(business, async () => {
                reads++;
                return "fake-host-token";
            })
        )(pool, user.id);
        assert.equal(reads, 0); // Changed destination never receives the credential.
        targets = [{ server: server("replacement"), fingerprint: "new-server" }];
        bindings = create();
        await bindings.setup();
        await (
            await bindings.prepareHostGrants(business, async () => {
                reads++;
                return "fake-host-token";
            })
        )(pool, user.id);
        assert.equal(reads, 0); // Removing A must not repin the legacy identity to a new sole MCP.
    } finally {
        upstream.closeAllConnections();
        await new Promise((resolve) => upstream.close(resolve));
    }
});
test("encrypted credentials cannot be moved between users, tenants, connections or grant versions", () => {
    const cipher = new McpCredentialCipher("a".repeat(64));
    const row = {
        tenant_id: "platform:a",
        user_id: "platform-user:a",
        server_id: "mcp-a",
        id: "grant-a",
        fingerprint: "target-a",
    };
    const ciphertext = cipher.encrypt(bindingScope(row), "test-only-business-token");
    assert.equal(cipher.decrypt(bindingScope(row), ciphertext), "test-only-business-token");
    assert.notEqual(cipher.encrypt(bindingScope(row), "test-only-business-token"), ciphertext);
    for (const [key, value] of Object.entries({
        tenant_id: "platform:b",
        user_id: "platform-user:b",
        server_id: "mcp-b",
        id: "grant-b",
        fingerprint: "target-b",
    }))
        assert.throws(() => cipher.decrypt(bindingScope({ ...row, [key]: value }), ciphertext));
    assert.throws(() =>
        new McpCredentialCipher("b".repeat(64)).decrypt(bindingScope(row), ciphertext),
    );
    const parts = ciphertext.split(".");
    parts[2] = (parts[2][0] === "A" ? "B" : "A") + parts[2].slice(1);
    assert.throws(() => cipher.decrypt(bindingScope(row), parts.join(".")));
});
test("legacy Product A credentials do not reach an added MCP or changed target", async () => {
    let targets = [{ server: server("mcp-a"), fingerprint: "original-a" }];
    let reads = 0;
    const legacy = {
        endpoint: "https://business.example/me",
        allowedOrigin: "https://business.example",
        cookieName: "business_token",
        tenantId: "business-a",
        localHttp: false,
        idPath: "id",
        displayNamePath: "name",
        statusPath: "status",
        activeStatus: "ACTIVE",
        browserOrigins: [],
    };
    const bindings = new McpAccountBindings(
        {},
        new McpCredentialCipher("a".repeat(64)),
        () => targets,
        config,
        async () => {},
        legacy,
    );
    assert.equal(
        await bindings.legacyCredentialFor("mcp-a", async () => {
            reads++;
            return "a-token";
        }),
        "a-token",
    );
    targets.push({ server: server("mcp-b"), fingerprint: "new-b" });
    await assert.rejects(
        bindings.legacyCredentialFor("mcp-b", async () => {
            reads++;
            return "a-token";
        }),
        { code: "MCP_AUTH_REQUIRED" },
    );
    targets = [{ server: server("mcp-a"), fingerprint: "replaced-a" }];
    await assert.rejects(
        bindings.legacyCredentialFor("mcp-a", async () => {
            reads++;
            return "a-token";
        }),
        { code: "MCP_AUTH_REQUIRED" },
    );
    assert.equal(reads, 1);
});
test("snapshots contain only the selected user's connections, even after another user's discovery", async () => {
    const connected = [];
    const runtime = new DynamicMcpRuntime(
        () => ({ secret: "test-secret-".repeat(8), servers: [server("mcp-a"), server("mcp-b")] }),
        undefined,
        async (cfg) => {
            const id = cfg.servers[0].serverId;
            connected.push(id);
            return {
                tools: [{ name: id }],
                serverStatuses: [],
                toolStatuses: [{ serverId: id }],
                loadSkills: async () => [],
                close: async () => {},
            };
        },
    );
    try {
        assert.deepEqual(
            (await runtime.snapshot(["mcp-a"])).tools.map((t) => t.name),
            ["mcp-a"],
        );
        assert.deepEqual(connected, ["mcp-a"]);
        assert.deepEqual(
            (await runtime.snapshot(["mcp-b"])).tools.map((t) => t.name),
            ["mcp-b"],
        );
        assert.deepEqual((await runtime.snapshot([])).tools, []);
        assert.deepEqual(
            (await runtime.snapshot(["mcp-a"])).tools.map((t) => t.name),
            ["mcp-a"],
        );
    } finally {
        await runtime.close();
    }
});

test("one MCP's invalid skills do not block another authorized MCP", async () => {
    const runtime = new DynamicMcpRuntime(
        () => ({ secret: "test-secret-".repeat(8), servers: [server("mcp-a"), server("mcp-b")] }),
        undefined,
        async (cfg) => {
            const id = cfg.servers[0].serverId;
            return {
                tools: [],
                serverStatuses: [],
                toolStatuses: [],
                loadSkills: async () => {
                    if (id === "mcp-a") throw Error("Expired user authorization");
                    return [{ serverId: id, name: "approved-skill" }];
                },
                close: async () => {},
            };
        },
    );
    try {
        const snapshot = await runtime.snapshot(["mcp-a", "mcp-b"]);
        assert.deepEqual(await snapshot.loadSkills({}), [
            { serverId: "mcp-b", name: "approved-skill" },
        ]);
    } finally {
        await runtime.close();
    }
});
