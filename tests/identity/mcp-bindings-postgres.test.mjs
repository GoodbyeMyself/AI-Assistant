/** 专用 PostgreSQL 上验证 v2 凭据归属、Run 版本、密文和平台会话撤销；不请求业务接口。 */
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { PlatformAccountService } from "../../apps/agent-server/dist/modules/identity/accounts/service.js";
import { platformAccountsConfigSchema } from "../../apps/agent-server/dist/modules/identity/accounts/config.js";
import { hashPassword } from "../../apps/agent-server/dist/modules/identity/accounts/password.js";
import { McpAccountBindings } from "../../apps/agent-server/dist/modules/mcp/accounts/service.js";
import { McpCredentialCipher } from "../../apps/agent-server/dist/modules/mcp/accounts/crypto.js";
const require = createRequire(new URL("../../apps/agent-server/package.json", import.meta.url));
const databaseUrl = process.env.PLATFORM_ACCOUNTS_TEST_DATABASE_URL;
if (databaseUrl && !decodeURIComponent(new URL(databaseUrl).pathname).endsWith("_accounts_test"))
    throw Error("Use an empty dedicated *_accounts_test database only.");

/** 构造真实平台登录请求，只使用测试账号。 */
const request = (cookie = "", method = "GET") =>
    new Request("http://localhost/api/v1/auth/session", {
        method,
        headers: {
            cookie: cookie.split(";")[0],
            origin: "http://localhost:8080",
            "x-platform-request": "1",
        },
    });

test(
    "PostgreSQL: v2 owner isolation, ciphertext, Run pinning, host mapping and revocation",
    { skip: !databaseUrl },
    async () => {
        const { Pool } = require("pg");
        const pool = new Pool({ connectionString: databaseUrl, max: 6 });
        const lease = await pool.connect();
        let locked = false,
            created = false;
        try {
            locked = (await lease.query("SELECT pg_try_advisory_lock(74102832) AS locked")).rows[0]
                .locked;
            assert.equal(locked, true);
            assert.equal(
                (await pool.query("SELECT to_regclass('assistant.platform_accounts') AS name"))
                    .rows[0].name,
                null,
                "Use empty account test database",
            );
            const config = platformAccountsConfigSchema.parse({
                tenantId: "platform:test",
                browserOrigins: ["http://localhost:8080"],
                localHttp: true,
                hostGrantTargets: [{ serverId: "mcp-a", issuerRef: "issuer-a" }],
                bootstrapAdmin: {
                    username: "admin",
                    displayName: "Admin",
                    passwordHash: await hashPassword("test-password-admin"),
                },
            });
            const accounts = new PlatformAccountService(pool, config);
            created = true;
            await accounts.setup();
            const admin = await accounts.authenticate(
                request(
                    await accounts.login(
                        { username: "admin", password: "test-password-admin" },
                        request("", "POST"),
                    ),
                ),
            );
            await accounts.create(
                { username: "user1", displayName: "User", password: "test-password-user" },
                admin,
            );
            const user = await accounts.authenticate(
                request(
                    await accounts.login(
                        { username: "user1", password: "test-password-user" },
                        request("", "POST"),
                    ),
                ),
            );
            let targets = ["a", "b"].map((id) => ({
                server: {
                    serverId: "mcp-" + id,
                    endpoint: "https://mcp-" + id + ".example/mcp",
                    allowedHosts: ["mcp-" + id + ".example"],
                    enabled: true,
                    localDemoHttp: false,
                    authentication: "current-user",
                    approvals: [],
                },
                fingerprint: "target-" + id,
            }));
            const cipher = new McpCredentialCipher("a".repeat(64));
            const bindings = new McpAccountBindings(pool, cipher, () => targets, config);
            await bindings.setup();
            accounts.revokeMcpBindings = (client, id) => bindings.revokeForAccount(client, id);
            await bindings.bind("mcp-a", { mode: "token", token: "test-a-token" }, admin);
            assert.equal((await bindings.list(user)).items[0].status, "unbound");
            const ctx = {
                principalId: admin.id,
                tenantId: admin.tenantId,
                authorizationRef: admin.authorizationRef,
                serverId: "mcp-a",
            };
            assert.equal(await bindings.credentialFor(ctx), "test-a-token");
            await assert.rejects(bindings.credentialFor({ ...ctx, principalId: user.id }), {
                code: "UNAUTHENTICATED",
            });
            await assert.rejects(bindings.credentialFor({ ...ctx, tenantId: "platform:other" }), {
                code: "MCP_AUTH_REQUIRED",
            });
            const row = (
                await pool.query(
                    "SELECT * FROM assistant.mcp_business_credentials WHERE user_id=$1",
                    [admin.id],
                )
            ).rows[0];
            assert.equal(row.credential_version, 2);
            assert.ok(!row.credential.includes("test-a-token"));
            const wrong = new McpAccountBindings(
                pool,
                new McpCredentialCipher("b".repeat(64)),
                () => targets,
                config,
            );
            await assert.rejects(wrong.credentialFor(ctx));
            const runId = randomUUID();
            await bindings.forRun(admin, runId);
            assert.equal(await bindings.credentialFor({ ...ctx, runId }), "test-a-token");
            await bindings.bind("mcp-a", { mode: "token", token: "replacement-token" }, admin);
            await assert.rejects(bindings.credentialFor({ ...ctx, runId }), {
                code: "MCP_BINDING_CHANGED",
            });
            targets = targets.map((target) => ({
                ...target,
                fingerprint: target.fingerprint + "-changed",
            }));
            await assert.rejects(bindings.credentialFor(ctx), { code: "MCP_AUTH_REQUIRED" });

            // 宿主凭据只写入当前关联平台用户的 mcp-a，mcp-b 保持原手动值。
            await bindings.bind("mcp-b", { mode: "token", token: "manual-b" }, user);
            const persist = await bindings.prepareHostGrants(
                { ...user, id: "business-user", tenantId: "business-a" },
                async () => "host-token",
                "issuer-a",
            );
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                await persist(client, user.id);
                await client.query("COMMIT");
            } catch (error) {
                await client.query("ROLLBACK");
                throw error;
            } finally {
                client.release();
            }
            assert.equal((await bindings.list(user)).items[0].authorizationSource, "host");
            assert.equal(
                await bindings.credentialFor({
                    ...ctx,
                    principalId: user.id,
                    authorizationRef: user.authorizationRef,
                    serverId: "mcp-b",
                }),
                "manual-b",
            );
            await bindings.disconnect("mcp-a", user);
            assert.equal((await bindings.list(user)).items[0].status, "revoked");

            await accounts.changePassword(
                { currentPassword: "test-password-admin", password: "test-new-password-admin" },
                admin,
            );
            assert.equal(
                (
                    await pool.query(
                        "SELECT COUNT(*)::int AS count FROM assistant.mcp_business_credentials WHERE user_id=$1",
                        [admin.id],
                    )
                ).rows[0].count,
                0,
            );
            await assert.rejects(bindings.credentialFor(ctx), { code: "UNAUTHENTICATED" });
        } finally {
            if (created)
                await pool.query(
                    "DROP TABLE IF EXISTS assistant.mcp_business_credentials,assistant.mcp_binding_runs,assistant.mcp_binding_audit,assistant.platform_account_sessions,assistant.platform_login_attempts,assistant.platform_account_audit,assistant.platform_accounts",
                );
            if (locked) await lease.query("SELECT pg_advisory_unlock(74102832)");
            lease.release();
            await pool.end();
        }
    },
);
