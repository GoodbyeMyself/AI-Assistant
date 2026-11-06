/** 验证 v2 本人业务凭据：AAD、保存、解析、Run 钉扎、宿主接续与管理面状态。 */

import assert from "node:assert/strict";
import test from "node:test";
import {
    BusinessCredentials,
    businessCredentialScope,
} from "../../apps/agent-server/dist/modules/mcp/accounts/business-credentials.js";
import { McpCredentialCipher } from "../../apps/agent-server/dist/modules/mcp/accounts/crypto.js";
import { McpAccountBindings } from "../../apps/agent-server/dist/modules/mcp/accounts/service.js";
import { platformAccountsConfigSchema } from "../../apps/agent-server/dist/modules/identity/accounts/config.js";

const cipher = () => new McpCredentialCipher("ab".repeat(32));

/** 构造只覆盖 v2 语句的内存池；未知 SQL 直接失败，避免测试假装覆盖。 */
function fakePool() {
    const credentials = new Map();
    const runs = new Map();
    const audit = [];

    const key = (values) => `${values[0]}|${values[1]}|${values[2]}`;

    /** 按语句前缀模拟数据库行为。 */
    const query = async (sql, values = []) => {
        if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)) return { rowCount: 0, rows: [] };
        if (sql.startsWith("CREATE TABLE") || sql.startsWith("CREATE INDEX"))
            return { rowCount: 0, rows: [] };
        if (sql.startsWith("SELECT 1 FROM assistant.platform_account_sessions"))
            return { rowCount: 1, rows: [] };
        if (sql.startsWith("INSERT INTO assistant.platform_login_attempts"))
            return { rowCount: 1, rows: [{ attempts: 1 }] };
        if (sql.startsWith("INSERT INTO assistant.mcp_business_credentials")) {
            const [
                tenant_id,
                user_id,
                server_id,
                binding_id,
                target_fingerprint,
                credential,
                source,
                source_issuer_ref,
                hours,
            ] = values;
            credentials.set(key(values), {
                tenant_id,
                user_id,
                server_id,
                binding_id,
                credential_version: 2,
                target_fingerprint,
                credential,
                source,
                source_issuer_ref,
                expires_at: new Date(Date.now() + Number(hours) * 3_600_000),
                status: "saved",
            });
            return { rowCount: 1, rows: [] };
        }
        if (
            sql.startsWith(
                "SELECT * FROM assistant.mcp_business_credentials WHERE tenant_id=$1 AND user_id=$2 AND server_id=$3",
            )
        ) {
            const row = credentials.get(key(values));
            return { rows: row ? [row] : [] };
        }
        if (
            sql.startsWith(
                "SELECT * FROM assistant.mcp_business_credentials WHERE tenant_id=$1 AND user_id=$2",
            )
        )
            return {
                rows: [...credentials.values()].filter(
                    (row) => row.tenant_id === values[0] && row.user_id === values[1],
                ),
            };
        if (sql.startsWith("UPDATE assistant.mcp_business_credentials SET status='revoked'")) {
            const row = credentials.get(key(values));
            if (row) {
                row.status = "revoked";
                row.credential = "";
            }
            return { rowCount: row ? 1 : 0, rows: [] };
        }
        if (
            sql.startsWith(
                "DELETE FROM assistant.mcp_business_credentials WHERE user_id=$1 AND source='host'",
            )
        ) {
            const removed = [...credentials.values()].filter(
                (row) => row.user_id === values[0] && row.source === "host",
            );
            for (const row of removed)
                credentials.delete(key([row.tenant_id, row.user_id, row.server_id]));
            return {
                rowCount: removed.length,
                rows: removed.map((row) => ({
                    tenant_id: row.tenant_id,
                    server_id: row.server_id,
                })),
            };
        }
        if (sql.startsWith("DELETE FROM assistant.mcp_business_credentials WHERE user_id=$1")) {
            const removed = [...credentials.values()].filter((row) => row.user_id === values[0]);
            for (const row of removed)
                credentials.delete(key([row.tenant_id, row.user_id, row.server_id]));
            return {
                rowCount: removed.length,
                rows: removed.map((row) => ({
                    tenant_id: row.tenant_id,
                    server_id: row.server_id,
                })),
            };
        }
        if (sql.startsWith("INSERT INTO assistant.mcp_binding_runs")) {
            const pin = values.slice(0, 2).join("|");
            if (!runs.has(pin)) runs.set(pin, values.join("|"));
            return { rowCount: 1, rows: [] };
        }
        if (sql.startsWith("SELECT 1 FROM assistant.mcp_binding_runs"))
            return {
                rowCount: runs.get(values.slice(0, 2).join("|")) === values.join("|") ? 1 : 0,
                rows: [],
            };
        if (sql.startsWith("INSERT INTO assistant.mcp_binding_audit")) {
            // 审计动作是 SQL 字面量，不在参数数组里。
            audit.push(/'([a-z-]+)'\)$/.exec(sql.trim())?.[1] ?? "unknown");
            return { rowCount: 1, rows: [] };
        }
        throw new Error(`Unexpected SQL in fake pool: ${sql.slice(0, 90)}`);
    };

    return {
        pool: { query, connect: async () => ({ query, release() {} }) },
        credentials,
        runs,
        audit,
    };
}

const server = (id, enabled = true) => ({
    serverId: id,
    endpoint: `https://${id}.example/mcp`,
    allowedHosts: [`${id}.example`],
    enabled,
    authentication: "current-user",
    localDemoHttp: false,
    approvals: [],
});

const principal = (id = "platform-user:alice") => ({
    id,
    tenantId: "platform:test",
    displayName: "Alice",
    authorizationRef: "platform-account:session",
    permissionScopes: [],
    authorizedObjectIds: [],
});

test("credential AAD binds tenant, user, target and binding identity", () => {
    const row = {
        tenant_id: "tenant-a",
        user_id: "user-a",
        server_id: "server-a",
        binding_id: "binding-a",
        target_fingerprint: "fingerprint-a",
    };
    const scope = businessCredentialScope(row);
    const value = cipher().encrypt(scope, JSON.stringify({ token: "test-only-token" }));
    assert.equal(cipher().decrypt(scope, value), JSON.stringify({ token: "test-only-token" }));

    for (const key of ["tenant_id", "user_id", "server_id", "binding_id", "target_fingerprint"]) {
        assert.throws(
            () => cipher().decrypt(businessCredentialScope({ ...row, [key]: "other" }), value),
            `changing ${key} must invalidate the ciphertext`,
        );
    }
});

test("save replaces the binding and Run pins cannot outlive a replaced credential", async () => {
    const { pool } = fakePool();
    const store = new BusinessCredentials(pool, cipher());
    await store.setup();

    const first = await store.save({
        tenantId: "t",
        userId: "u",
        serverId: "s",
        fingerprint: "f",
        token: "token-1",
        source: "manual",
        hours: 8,
    });
    assert.equal(
        await store.resolve({ tenantId: "t", userId: "u", serverId: "s", fingerprint: "f" }),
        "token-1",
    );

    const second = await store.save({
        tenantId: "t",
        userId: "u",
        serverId: "s",
        fingerprint: "f",
        token: "token-2",
        source: "manual",
        hours: 8,
    });
    assert.notEqual(first, second);

    // 旧 Run 钉扎在 first 上，凭据已被替换后必须拒绝而不是沿用新身份。
    await pool.query(
        "INSERT INTO assistant.mcp_binding_runs(run_id,server_id,tenant_id,user_id,binding_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(run_id,server_id) DO NOTHING",
        ["run-old", "s", "t", "u", first],
    );
    await assert.rejects(
        store.resolve({
            tenantId: "t",
            userId: "u",
            serverId: "s",
            fingerprint: "f",
            runId: "run-old",
        }),
        { code: "MCP_BINDING_CHANGED" },
    );

    await store.markRun(pool, {
        runId: "run-new",
        tenantId: "t",
        userId: "u",
        serverId: "s",
        bindingId: second,
    });
    assert.equal(
        await store.resolve({
            tenantId: "t",
            userId: "u",
            serverId: "s",
            fingerprint: "f",
            runId: "run-new",
        }),
        "token-2",
    );
});

test("resolve rejects missing, expired, drifted and foreign credentials", async () => {
    const { pool, credentials } = fakePool();
    const store = new BusinessCredentials(pool, cipher());
    await store.setup();
    await assert.rejects(
        store.resolve({ tenantId: "t", userId: "u", serverId: "s", fingerprint: "f" }),
        { code: "MCP_AUTH_REQUIRED" },
    );

    await store.save({
        tenantId: "t",
        userId: "u",
        serverId: "s",
        fingerprint: "f",
        token: "token",
        source: "manual",
        hours: 8,
    });
    const row = credentials.get("t|u|s");

    row.expires_at = new Date(Date.now() - 1_000);
    await assert.rejects(
        store.resolve({ tenantId: "t", userId: "u", serverId: "s", fingerprint: "f" }),
        { code: "MCP_AUTH_REQUIRED" },
    );

    row.expires_at = new Date(Date.now() + 3_600_000);
    await assert.rejects(
        store.resolve({ tenantId: "t", userId: "u", serverId: "s", fingerprint: "changed" }),
        { code: "MCP_AUTH_REQUIRED" },
    );

    row.status = "revoked";
    await assert.rejects(
        store.resolve({ tenantId: "t", userId: "u", serverId: "s", fingerprint: "f" }),
        { code: "MCP_AUTH_REQUIRED" },
    );

    row.status = "saved";
    await assert.rejects(
        store.resolve({ tenantId: "t", userId: "other", serverId: "s", fingerprint: "f" }),
        { code: "MCP_AUTH_REQUIRED" },
    );
});

test("manual ticket saves without a provider and never touches MCP discovery", async (t) => {
    t.mock.method(globalThis, "fetch", async () => {
        throw new Error("Saving must not contact business or MCP");
    });
    const { pool, audit } = fakePool();
    const settings = platformAccountsConfigSchema.parse({
        tenantId: "platform:test",
        browserOrigins: ["https://assistant.example"],
    });
    const targets = [{ server: server("mcp-a"), fingerprint: "fingerprint-a" }];
    const bindings = new McpAccountBindings(pool, cipher(), () => targets, settings);
    await bindings.setup();

    // 没有配置任何 provider：保存仍必须成功，且不发起 tools/list。
    await bindings.bind("mcp-a", { mode: "token", token: "business-token" }, principal());
    assert.deepEqual(audit, ["bind"]);

    const listed = await bindings.list(principal());
    assert.equal(listed.items[0].status, "saved");
    assert.equal(listed.items[0].canBind, true);
    assert.equal(
        await bindings.credentialFor({
            principalId: "platform-user:alice",
            tenantId: "platform:test",
            authorizationRef: "platform-account:session",
            serverId: "mcp-a",
        }),
        "business-token",
    );

    // 停用连接不接受新票证。
    targets[0] = { server: server("mcp-a", false), fingerprint: "fingerprint-a" };
    await assert.rejects(
        bindings.bind("mcp-a", { mode: "token", token: "business-token" }, principal()),
        { code: "MCP_BINDING_UNAVAILABLE" },
    );
});

test("account revoke removes every credential of that user", async () => {
    const { pool, credentials, audit } = fakePool();
    const settings = platformAccountsConfigSchema.parse({
        tenantId: "platform:test",
        browserOrigins: ["https://assistant.example"],
    });
    const targets = [
        { server: server("mcp-a"), fingerprint: "fingerprint-a" },
        { server: server("mcp-b"), fingerprint: "fingerprint-b" },
    ];
    const bindings = new McpAccountBindings(pool, cipher(), () => targets, settings);
    await bindings.setup();
    await bindings.bind("mcp-a", { mode: "token", token: "token-a" }, principal());
    await bindings.bind("mcp-b", { mode: "token", token: "token-b" }, principal());
    assert.equal(credentials.size, 2);

    const client = await pool.connect();
    await bindings.revokeForAccount(client, "platform-user:alice");
    assert.equal(credentials.size, 0);
    assert.deepEqual(audit.filter((action) => action === "account-revoke").length, 2);
});

test("host handoff only replaces the explicit owner's matching target without probing identity", async (t) => {
    t.mock.method(globalThis, "fetch", async () => {
        throw new Error("Host identity must not be probed again");
    });
    const { pool, credentials } = fakePool();
    const settings = platformAccountsConfigSchema.parse({
        tenantId: "platform:test",
        browserOrigins: ["https://assistant.example"],
        hostGrantTargets: [
            { serverId: "mcp-a", issuerRef: "issuer-a" },
            { serverId: "mcp-b", issuerRef: "issuer-b" },
        ],
    });
    const targets = [
        { server: server("mcp-a"), fingerprint: "fingerprint-a" },
        { server: server("mcp-b"), fingerprint: "fingerprint-b" },
    ];
    const bindings = new McpAccountBindings(pool, cipher(), () => targets, settings);
    await bindings.setup();
    await bindings.bind("mcp-a", { mode: "token", token: "manual-a" }, principal());
    await bindings.bind("mcp-b", { mode: "token", token: "manual-b" }, principal());
    await bindings.bind(
        "mcp-a",
        { mode: "token", token: "other-owner" },
        principal("platform-user:bob"),
    );
    const previous = credentials.get("platform:test|platform-user:alice|mcp-a").binding_id;
    const persist = await bindings.prepareHostGrants(
        { ...principal(), id: "business-user", tenantId: "business-a" },
        async () => "host-token",
        "issuer-a",
    );
    await persist(await pool.connect(), "platform-user:alice");
    const a = credentials.get("platform:test|platform-user:alice|mcp-a");
    assert.equal(a.source, "host");
    assert.equal(a.source_issuer_ref, "issuer-a");
    assert.notEqual(a.binding_id, previous);
    assert.equal(credentials.get("platform:test|platform-user:alice|mcp-b").source, "manual");
    assert.equal(credentials.get("platform:test|platform-user:bob|mcp-a").source, "manual");

    const changed = await bindings.prepareHostGrants(
        principal(),
        async () => "new-token",
        "issuer-a",
    );
    targets[0] = { ...targets[0], fingerprint: "changed" };
    await assert.rejects(changed(await pool.connect(), "platform-user:alice"), {
        code: "MCP_AUTH_REQUIRED",
    });
    let read = false;
    const empty = await bindings.prepareHostGrants(
        principal(),
        async () => {
            read = true;
            return "unused";
        },
        "unknown",
    );
    await empty(await pool.connect(), "platform-user:alice");
    assert.equal(read, false);
});

test("new deployment config rejects provider fields and ambiguous host targets", () => {
    const base = { tenantId: "platform:test", browserOrigins: ["https://assistant.example"] };
    assert.equal(
        platformAccountsConfigSchema.safeParse({ ...base, mcpAccounts: [] }).success,
        false,
    );
    assert.equal(
        platformAccountsConfigSchema.safeParse({ ...base, businessCredentialHours: 25 }).success,
        false,
    );
    assert.equal(
        platformAccountsConfigSchema.safeParse({
            ...base,
            hostGrantTargets: [
                { serverId: "mcp-a", issuerRef: "one" },
                { serverId: "mcp-a", issuerRef: "two" },
            ],
        }).success,
        false,
    );
});

test("credential retention is bounded and unsupported versions are rejected", async () => {
    const { pool, credentials } = fakePool();
    const store = new BusinessCredentials(pool, cipher());
    const input = {
        tenantId: "t",
        userId: "u",
        serverId: "s",
        fingerprint: "f",
        token: "test-token",
        source: "manual",
        hours: 8,
    };
    for (const hours of [0, 25, 1.5])
        await assert.rejects(store.save({ ...input, hours }), { code: "MCP_AUTH_REQUIRED" });
    await store.save(input);
    credentials.get("t|u|s").credential_version = 1;
    await assert.rejects(store.resolve(input), { code: "MCP_AUTH_REQUIRED" });
});

test("revocation while reading a pinned credential cannot return its token", async () => {
    const { pool, credentials } = fakePool();
    const input = {
        tenantId: "t",
        userId: "u",
        serverId: "s",
        fingerprint: "f",
        token: "test-token",
        source: "manual",
        hours: 8,
    };
    await new BusinessCredentials(pool, cipher()).save(input);
    let reads = 0;
    const racingPool = {
        ...pool,
        query: async (sql, values) => {
            if (sql.startsWith("SELECT * FROM assistant.mcp_business_credentials") && ++reads === 2)
                credentials.delete("t|u|s");
            return pool.query(sql, values);
        },
    };
    await assert.rejects(new BusinessCredentials(racingPool, cipher()).resolve(input), {
        code: "MCP_AUTH_REQUIRED",
    });
});

test("disconnect clears the ciphertext and exposes revoked state without changing another owner", async () => {
    const { pool, credentials } = fakePool();
    const settings = platformAccountsConfigSchema.parse({
        tenantId: "platform:test",
        browserOrigins: ["https://assistant.example"],
    });
    const bindings = new McpAccountBindings(
        pool,
        cipher(),
        () => [{ server: server("mcp-a"), fingerprint: "f" }],
        settings,
    );
    await bindings.setup();
    await bindings.bind("mcp-a", { mode: "token", token: "alice-token" }, principal());
    await bindings.bind(
        "mcp-a",
        { mode: "token", token: "bob-token" },
        principal("platform-user:bob"),
    );
    await bindings.disconnect("mcp-a", principal());
    assert.equal(credentials.get("platform:test|platform-user:alice|mcp-a").credential, "");
    assert.equal((await bindings.list(principal())).items[0].status, "revoked");
    assert.equal((await bindings.list(principal())).items[0].hasBinding, false);
    assert.equal((await bindings.list(principal("platform-user:bob"))).items[0].status, "saved");
});
