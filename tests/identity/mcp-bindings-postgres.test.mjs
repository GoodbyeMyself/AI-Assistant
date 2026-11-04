/** 验证MCP绑定PostgreSQL的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { createServer } from "node:http";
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

/** 请求当前状态。 */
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
    "real PostgreSQL + Mock upstream: per-owner bindings, revocation, wrong-key failure, target changes and audit roles",
    { skip: !databaseUrl },
    async () => {
        const { Pool } = require("pg");
        const pool = new Pool({ connectionString: databaseUrl, max: 6 });
        const lease = await pool.connect();
        let locked = false,
            created = false;
        let rejectA = false;
        const profile = createServer((req, res) => {
            const scope = req.url === "/profile-a" ? "a" : "b";
            const token = req.headers.authorization;
            if (token !== `Bearer test-${scope}-token` || (scope === "a" && rejectA)) {
                res.writeHead(401);
                res.end();
                return;
            }
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
                JSON.stringify({
                    id: `business-${scope}-user`,
                    name: `Mock ${scope}`,
                    role: scope === "b" ? "ADMIN" : "USER",
                    status: "ACTIVE",
                }),
            );
        });
        await new Promise((resolve) => profile.listen(0, "127.0.0.1", resolve));
        const origin = `http://127.0.0.1:${profile.address().port}`;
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
            created = true;

            /** 提供身份。 */
            const identity = (id) => ({
                endpoint: `${origin}/profile-${id}`,
                allowedOrigin: origin,
                cookieName: `business_${id}`,
                tenantId: `business-${id}`,
                localHttp: true,
                idPath: "id",
                displayNamePath: "name",
                rolePath: "role",
                statusPath: "status",
                activeStatus: "ACTIVE",
                adminRoles: ["ADMIN"],
            });
            const config = platformAccountsConfigSchema.parse({
                tenantId: "platform:test",
                browserOrigins: ["http://localhost:8080"],
                localHttp: true,
                bootstrapAdmin: {
                    username: "admin",
                    displayName: "Admin",
                    passwordHash: await hashPassword("test-password-admin"),
                },
                mcpAccounts: [
                    { serverId: "mcp-a", identity: identity("a") },
                    { serverId: "mcp-b", identity: identity("b") },
                ],
            });
            const accounts = new PlatformAccountService(pool, config);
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
                    serverId: `mcp-${id}`,
                    name: `MCP ${id}`,
                    enabled: true,
                    endpoint: `${origin}/mcp-${id}`,
                    allowedHosts: [new URL(origin).host],
                    localDemoHttp: true,
                    authentication: "current-user",
                    approvals: [],
                },
                fingerprint: `target-${id}`,
            }));
            const cipher = new McpCredentialCipher("a".repeat(64));

            /** 提供probe。 */
            const probe = async (target, token) =>
                assert.equal(token, `test-${target.server.serverId.slice(-1)}-token`); // Mock MCP handshake, not a real business call.
            const bindings = new McpAccountBindings(pool, cipher, () => targets, config, probe);
            await bindings.setup();
            accounts.revokeMcpBindings = (client, id) => bindings.revokeForAccount(client, id);
            await assert.rejects(bindings.configure("mcp-a", { identity: identity("a") }, user), {
                code: "FORBIDDEN",
            });
            await assert.rejects(
                bindings.configure(
                    "mcp-a",
                    {
                        identity: {
                            ...identity("a"),
                            endpoint: "http://169.254.169.254/me",
                            allowedOrigin: "http://169.254.169.254",
                        },
                    },
                    admin,
                ),
                { code: "INVALID_INPUT" },
            );
            await assert.rejects(
                bindings.bind(
                    "mcp-a",
                    { mode: "token", token: "test-b-token" },
                    admin,
                    request("", "POST"),
                ),
                { code: "MCP_AUTH_REQUIRED" },
            );
            await bindings.bind(
                "mcp-a",
                { mode: "token", token: "test-a-token" },
                admin,
                request("", "POST"),
            );
            await bindings.bind(
                "mcp-b",
                { mode: "token", token: "test-b-token" },
                admin,
                request("", "POST"),
            );
            assert.ok(!JSON.stringify(await bindings.list(admin)).includes("test-a-token"));
            assert.equal((await bindings.list(user)).items[0].status, "unbound");
            await bindings.bind(
                "mcp-a",
                { mode: "session" },
                user,
                new Request("http://localhost/api/v1/auth/mcp-connections/mcp-a", {
                    method: "POST",
                    headers: {
                        origin: "http://localhost:8080",
                        "x-platform-request": "1",
                        cookie: "business_a=test-a-token",
                    },
                }),
            );
            assert.equal((await bindings.list(user)).items[0].accountName, "Mock a");
            let releaseProbe;
            let enteredProbe;
            const probeEntered = new Promise((resolve) => {
                enteredProbe = resolve;
            });
            const probeReleased = new Promise((resolve) => {
                releaseProbe = resolve;
            });
            const pendingBindings = new McpAccountBindings(
                pool,
                cipher,
                () => targets,
                config,
                async () => {
                    enteredProbe();
                    await probeReleased;
                },
            );
            const pendingBind = pendingBindings.bind(
                "mcp-a",
                { mode: "token", token: "test-a-token" },
                user,
                request("", "POST"),
            );
            await probeEntered;
            await bindings.disconnect("mcp-a", user);
            releaseProbe();
            await assert.rejects(pendingBind, { code: "MCP_BINDING_CHANGED" });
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
            const run = randomUUID();
            await bindings.forRun(admin, run);
            assert.equal(await bindings.credentialFor({ ...ctx, runId: run }), "test-a-token");
            const wrong = new McpAccountBindings(
                pool,
                new McpCredentialCipher("b".repeat(64)),
                () => targets,
                config,
                probe,
            );
            await assert.rejects(wrong.setup());
            const restarted = new McpAccountBindings(pool, cipher, () => targets, config, probe);
            await restarted.setup();
            assert.equal(await restarted.credentialFor(ctx), "test-a-token");
            await assert.rejects(bindings.auditIdentityFor(admin, "mcp-a"), { code: "FORBIDDEN" });
            assert.deepEqual(await bindings.auditIdentityFor(admin, "mcp-b"), {
                id: "business-b-user",
                tenantId: "business-b",
            });
            await bindings.bind(
                "mcp-a",
                { mode: "token", token: "test-a-token" },
                admin,
                request("", "POST"),
            );
            await assert.rejects(bindings.credentialFor({ ...ctx, runId: run }), {
                code: "MCP_BINDING_CHANGED",
            });
            await bindings.disconnect("mcp-a", admin);
            await assert.rejects(bindings.credentialFor(ctx), { code: "MCP_AUTH_REQUIRED" });
            assert.equal(
                await bindings.credentialFor({ ...ctx, serverId: "mcp-b" }),
                "test-b-token",
            );
            targets = targets.map((target) =>
                target.server.serverId === "mcp-b"
                    ? { ...target, fingerprint: "replaced-target" }
                    : target,
            );
            await assert.rejects(bindings.credentialFor({ ...ctx, serverId: "mcp-b" }), {
                code: "MCP_AUTH_REQUIRED",
            });
            targets = targets.map((target) =>
                target.server.serverId === "mcp-b"
                    ? { ...target, fingerprint: "target-b" }
                    : target,
            );
            await bindings.bind(
                "mcp-a",
                { mode: "token", token: "test-a-token" },
                admin,
                request("", "POST"),
            );
            // Actual PostgreSQL transaction with a Mock identity endpoint: host A must not grant B.
            const hostBindings = new McpAccountBindings(
                pool,
                cipher,
                () => targets,
                config,
                probe,
                identity("a"),
            );
            await hostBindings.setup();
            const persistHost = await hostBindings.prepareHostGrants(
                { ...user, id: "business-a-user", tenantId: "business-a" },
                async () => "test-a-token",
            );
            const transaction = await pool.connect();
            try {
                await transaction.query("BEGIN");
                await persistHost(transaction, user.id);
                await transaction.query("ROLLBACK");
                assert.equal(
                    (await hostBindings.list(user)).items.find((r) => r.serverId === "mcp-a")
                        .status,
                    "unbound",
                );
                await transaction.query("BEGIN");
                await persistHost(transaction, user.id);
                await transaction.query("COMMIT");
                assert.equal(
                    (await hostBindings.list(user)).items.find((r) => r.serverId === "mcp-a")
                        .authorizationSource,
                    "host",
                );
                assert.equal(
                    (await hostBindings.list(user)).items.find((r) => r.serverId === "mcp-b")
                        .status,
                    "unbound",
                );
                assert.equal(
                    await hostBindings.credentialFor({
                        principalId: user.id,
                        tenantId: user.tenantId,
                        authorizationRef: user.authorizationRef,
                        serverId: "mcp-a",
                    }),
                    "test-a-token",
                );
                await transaction.query("BEGIN");
                await hostBindings.revokeHostGrants(transaction, user.id);
                await transaction.query("COMMIT");
            } catch (error) {
                await transaction.query("ROLLBACK");
                throw error;
            } finally {
                transaction.release();
            }
            rejectA = true;
            const eligible = await bindings.forRun(admin, randomUUID());
            assert.deepEqual(eligible.serverIds, ["mcp-b"]);
            assert.equal(
                (await bindings.list(admin)).items.find((row) => row.serverId === "mcp-a").status,
                "expired",
            );
            await accounts.changePassword(
                { currentPassword: "test-password-admin", password: "test-new-password-admin" },
                admin,
            );
            assert.equal(
                (
                    await pool.query(
                        "SELECT COUNT(*)::int AS count FROM assistant.mcp_user_bindings WHERE user_id=$1",
                        [admin.id],
                    )
                ).rows[0].count,
                0,
            );
            await assert.rejects(bindings.credentialFor({ ...ctx, serverId: "mcp-b" }), {
                code: "UNAUTHENTICATED",
            });
        } finally {
            if (created)
                await pool.query(
                    "DROP TABLE IF EXISTS assistant.mcp_user_bindings,assistant.mcp_binding_epochs,assistant.mcp_binding_runs,assistant.mcp_binding_audit,assistant.mcp_account_providers,assistant.platform_account_sessions,assistant.platform_login_attempts,assistant.platform_account_audit,assistant.platform_accounts",
                );
            if (locked) await lease.query("SELECT pg_advisory_unlock(74102832)");
            lease.release();
            await pool.end();
            await new Promise((resolve) => profile.close(resolve));
        }
    },
);
