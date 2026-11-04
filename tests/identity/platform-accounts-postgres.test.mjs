/** 验证平台账号PostgreSQL的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { PlatformAccountService } from "../../apps/agent-server/dist/modules/identity/accounts/service.js";
import { HostHandoffService } from "../../apps/agent-server/dist/modules/identity/accounts/host-handoff.js";
import { hashPassword } from "../../apps/agent-server/dist/modules/identity/accounts/password.js";
const require = createRequire(new URL("../../apps/agent-server/package.json", import.meta.url));
const databaseUrl = process.env.PLATFORM_ACCOUNTS_TEST_DATABASE_URL;
if (databaseUrl && !decodeURIComponent(new URL(databaseUrl).pathname).endsWith("_accounts_test"))
    throw new Error("Use an empty, dedicated *_accounts_test database only.");

/** 请求当前状态。 */
const request = (cookie) =>
    new Request("http://localhost/api/v1/auth/session", {
        headers: {
            ...(cookie ? { cookie: cookie.split(";")[0] } : {}),
            origin: "http://localhost:8080",
            "x-platform-request": "1",
        },
    });

/** 提供mutation。 */
const mutation = () =>
    new Request("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: { origin: "http://localhost:8080", "x-platform-request": "1" },
    });
test(
    "PostgreSQL accounts persist, isolate roles and revoke sessions on reset, disable and password changes",
    { skip: !databaseUrl },
    async () => {
        const { Pool } = require("pg");
        const pool = new Pool({ connectionString: databaseUrl, max: 4 });
        const lease = await pool.connect();
        let owns = false;
        let created = false;
        try {
            owns = (await lease.query("SELECT pg_try_advisory_lock(74102832) AS locked")).rows[0]
                .locked;
            assert.equal(owns, true, "Do not share a running platform database");
            assert.equal(
                (
                    await pool.query(
                        "SELECT to_regclass('assistant.platform_accounts') AS table_name",
                    )
                ).rows[0].table_name,
                null,
                "Test database must not contain existing accounts",
            );
            const config = {
                tenantId: "platform:test",
                browserOrigins: ["http://localhost:8080"],
                localHttp: true,
                sessionHours: 8,
                bootstrapAdmin: {
                    username: "admin",
                    displayName: "Test Admin",
                    passwordHash: await hashPassword("test-admin-password-123"),
                },
            };
            const accounts = new PlatformAccountService(pool, config);
            created = true;
            await accounts.setup();
            await assert.rejects(
                accounts.login({ username: "admin", password: "wrong-password" }, mutation()),
                { code: "UNAUTHENTICATED" },
            );
            const adminCookie = await accounts.login(
                { username: "admin", password: "test-admin-password-123" },
                mutation(),
            );
            const admin = await accounts.authenticate(request(adminCookie));
            assert.equal(admin.tenantId, "platform:test");
            assert.match(admin.id, /^platform-user:/);
            assert.deepEqual(admin.permissionScopes, ["platform:admin"]);
            const createdUser = await accounts.create(
                { username: "user1", displayName: "User", password: "test-user-password-123" },
                admin,
            );
            let userCookie = await accounts.login(
                { username: "user1", password: "test-user-password-123" },
                mutation(),
            );
            const user = await accounts.authenticate(request(userCookie));
            assert.equal(user.id, createdUser.id);
            assert.deepEqual(user.permissionScopes, []);
            await assert.rejects(
                accounts.create(
                    {
                        username: "rogue",
                        displayName: "Rogue",
                        password: "test-user-password-123",
                        role: "admin",
                    },
                    user,
                ),
                { code: "FORBIDDEN" },
            );
            await assert.rejects(
                accounts.list({ ...admin, authorizationRef: "http:business-admin" }),
                {
                    code: "FORBIDDEN",
                },
            );
            await assert.rejects(accounts.setDisabled(admin.id, true, admin), {
                code: "INVALID_INPUT",
            });
            const hostPrincipal = {
                id: "host-user-1",
                tenantId: "host:test",
                displayName: "Mock Host User",
                permissionScopes: ["platform:admin"],
                authorizedObjectIds: [],
                authorizationRef: "host:test",
            };
            const handoff = new HostHandoffService(
                pool,
                accounts,
                {
                    authenticate: async () => hostPrincipal,
                    issueTemporaryCredential: () => "embed_mock",
                },
                "test-issuer",
                "Mock Host",
            );
            await handoff.setup();

            /** 提供交接请求。 */
            const handoffRequest = (cookie) =>
                new Request("http://localhost/api/v1/auth/host-handoff", {
                    method: "POST",
                    headers: {
                        origin: "http://localhost:8080",
                        "x-platform-request": "1",
                        ...(cookie ? { cookie: cookie.split(";")[0] } : {}),
                    },
                });

            /** 提供issue。 */
            const issue = async () =>
                (await handoff.create(handoffRequest(), "http://localhost:8080")).ticket;
            const firstTicket = await issue();
            assert.equal((await handoff.inspect(firstTicket, handoffRequest())).linked, false);
            await assert.rejects(handoff.exchange(firstTicket, handoffRequest(), true), {
                code: "UNAUTHENTICATED",
            });
            const handoffCookie = await handoff.exchange(
                firstTicket,
                handoffRequest(userCookie),
                true,
            );
            assert.equal((await accounts.authenticate(request(handoffCookie))).id, user.id);
            assert.deepEqual(
                (await accounts.authenticate(request(handoffCookie))).permissionScopes,
                [],
            );
            await assert.rejects(handoff.exchange(firstTicket, handoffRequest(), false), {
                code: "INVALID_HANDOFF",
            });
            const replay = await issue();
            const exchanges = await Promise.allSettled([
                handoff.exchange(replay, handoffRequest(), false),
                handoff.exchange(replay, handoffRequest(), false),
            ]);
            assert.equal(exchanges.filter((entry) => entry.status === "fulfilled").length, 1);
            await assert.rejects(
                handoff.exchange(await issue(), handoffRequest(adminCookie), false),
                {
                    code: "ACCOUNT_CONFLICT",
                },
            );
            const second = new HostHandoffService(
                pool,
                accounts,
                {
                    authenticate: async () => ({ ...hostPrincipal, id: "host-user-2" }),
                    issueTemporaryCredential: () => "embed_mock_2",
                },
                "test-issuer",
                "Mock Host",
            );
            await assert.rejects(
                second.exchange(
                    (await second.create(handoffRequest(), "http://localhost:8080")).ticket,
                    handoffRequest(userCookie),
                    true,
                ),
                { code: "ACCOUNT_CONFLICT" },
            );
            assert.equal(
                (
                    await pool.query(
                        "SELECT count(*)::int AS count FROM assistant.platform_host_identities",
                    )
                ).rows[0].count,
                1,
            );
            const beforeUnlink = await issue();
            await handoff.unlink(await accounts.authenticate(request(userCookie)));
            await assert.rejects(accounts.authenticate(request(handoffCookie)), {
                code: "UNAUTHENTICATED",
            });
            const directCookie = await handoff.exchange(beforeUnlink, handoffRequest(), false);
            const directUser = await accounts.authenticate(request(directCookie));
            assert.notEqual(directUser.id, user.id);
            assert.deepEqual(directUser.permissionScopes, []);
            assert.equal(await accounts.accountType(directUser), "host");
            const directRow = (
                await pool.query("SELECT * FROM assistant.platform_accounts WHERE id=$1", [
                    directUser.id,
                ])
            ).rows[0];
            assert.equal(directRow.password_hash, "host-only");
            assert.equal(directRow.role, "user");
            await assert.rejects(
                accounts.login({ username: directRow.username, password: "host-only" }, mutation()),
                { code: "UNAUTHENTICATED" },
            );
            await assert.rejects(
                accounts.resetPassword(
                    directUser.id,
                    { password: "test-forbidden-reset-123" },
                    admin,
                ),
                { code: "INVALID_INPUT" },
            );
            await assert.rejects(
                accounts.changePassword(
                    { currentPassword: "host-only", password: "test-forbidden-change-123" },
                    directUser,
                ),
                { code: "INVALID_INPUT" },
            );
            const reusedCookie = await handoff.exchange(await issue(), handoffRequest(), false);
            assert.equal((await accounts.authenticate(request(reusedCookie))).id, directUser.id);
            await assert.rejects(handoff.unlink(directUser), { code: "INVALID_INPUT" });
            await accounts.setDisabled(directUser.id, true, admin);
            await assert.rejects(handoff.exchange(await issue(), handoffRequest(), false), {
                code: "INVALID_HANDOFF",
            });
            assert.equal(
                (
                    await pool.query(
                        "SELECT count(*)::int AS count FROM assistant.platform_accounts WHERE account_type='host'",
                    )
                ).rows[0].count,
                1,
            );
            await accounts.setDisabled(directUser.id, false, admin);
            userCookie = await accounts.login(
                { username: "user1", password: "test-user-password-123" },
                mutation(),
            );
            const choice = await handoff.inspect(await issue(), handoffRequest(userCookie));
            assert.equal(choice.conflict, true);
            assert.equal(choice.canLink, true);
            const localLinkedCookie = await handoff.exchange(
                await issue(),
                handoffRequest(userCookie),
                true,
            );
            assert.equal((await accounts.authenticate(request(localLinkedCookie))).id, user.id);
            assert.equal(
                (
                    await pool.query(
                        "SELECT home_account_id FROM assistant.platform_host_identities WHERE account_id=$1",
                        [user.id],
                    )
                ).rows[0].home_account_id,
                directUser.id,
            );
            await handoff.unlink(await accounts.authenticate(request(localLinkedCookie)));
            const restoredHomeCookie = await handoff.exchange(
                await issue(),
                handoffRequest(),
                false,
            );
            assert.equal(
                (await accounts.authenticate(request(restoredHomeCookie))).id,
                directUser.id,
            );
            userCookie = await accounts.login(
                { username: "user1", password: "test-user-password-123" },
                mutation(),
            );
            const metadata = await accounts.list(admin);
            const otherIssuer = new HostHandoffService(
                pool,
                accounts,
                {
                    authenticate: async () => hostPrincipal,
                    issueTemporaryCredential: () => "embed_other_issuer",
                },
                "another-test-issuer",
                "Other Mock Host",
            );
            const otherTickets = await Promise.all([
                otherIssuer.create(handoffRequest(), "http://localhost:8080"),
                otherIssuer.create(handoffRequest(), "http://localhost:8080"),
            ]);
            const otherCookies = await Promise.all(
                otherTickets.map((item) =>
                    otherIssuer.exchange(item.ticket, handoffRequest(), false),
                ),
            );
            const otherUsers = await Promise.all(
                otherCookies.map((cookie) => accounts.authenticate(request(cookie))),
            );
            assert.equal(otherUsers[0].id, otherUsers[1].id);
            assert.notEqual(otherUsers[0].id, directUser.id);
            assert.deepEqual(otherUsers[0].permissionScopes, []);
            assert.ok(!JSON.stringify(metadata).includes("scrypt"));
            assert.ok(!JSON.stringify(metadata).includes("password"));
            const sessions = await pool.query(
                "SELECT digest FROM assistant.platform_account_sessions",
            );
            assert.ok(
                sessions.rows.every(
                    (row) => !adminCookie.includes(row.digest) && !userCookie.includes(row.digest),
                ),
            );
            const restarted = new PlatformAccountService(pool, {
                ...config,
                bootstrapAdmin: undefined,
            });
            await restarted.setup();
            assert.equal((await restarted.authenticate(request(userCookie))).id, user.id);
            await accounts.resetPassword(user.id, { password: "test-reset-password-123" }, admin);
            await assert.rejects(accounts.authenticate(request(userCookie)), {
                code: "UNAUTHENTICATED",
            });
            userCookie = await accounts.login(
                { username: "user1", password: "test-reset-password-123" },
                mutation(),
            );
            await accounts.setDisabled(user.id, true, admin);
            await assert.rejects(accounts.authenticate(request(userCookie)), {
                code: "UNAUTHENTICATED",
            });
            await assert.rejects(
                accounts.login(
                    { username: "user1", password: "test-reset-password-123" },
                    mutation(),
                ),
                { code: "UNAUTHENTICATED" },
            );
            await accounts.setDisabled(user.id, false, admin);
            userCookie = await accounts.login(
                { username: "user1", password: "test-reset-password-123" },
                mutation(),
            );
            const secondCookie = await accounts.login(
                { username: "user1", password: "test-reset-password-123" },
                mutation(),
            );
            const currentUser = await accounts.authenticate(request(userCookie));
            await accounts.changePassword(
                { currentPassword: "test-reset-password-123", password: "test-new-password-123" },
                currentUser,
            );
            for (const cookie of [userCookie, secondCookie])
                await assert.rejects(accounts.authenticate(request(cookie)), {
                    code: "UNAUTHENTICATED",
                });
            const newCookie = await accounts.login(
                { username: "user1", password: "test-new-password-123" },
                mutation(),
            );
            assert.equal((await accounts.authenticate(request(newCookie))).id, user.id);
            const logoutRequest = new Request("http://localhost/api/v1/auth/logout", {
                method: "POST",
                headers: {
                    cookie: newCookie.split(";")[0],
                    origin: "http://localhost:8080",
                    "x-platform-request": "1",
                },
            });
            assert.match(await accounts.logout(logoutRequest), /Max-Age=0/);
            await assert.rejects(accounts.authenticate(request(newCookie)), {
                code: "UNAUTHENTICATED",
            });
            for (let n = 0; n < 10; n++)
                await assert.rejects(
                    accounts.login({ username: "missing", password: "wrong-password" }, mutation()),
                    { code: "UNAUTHENTICATED" },
                );
            await assert.rejects(
                accounts.login({ username: "missing", password: "wrong-password" }, mutation()),
                { code: "RATE_LIMITED" },
            );
        } finally {
            if (created)
                await pool.query(
                    "DROP TABLE IF EXISTS assistant.platform_host_identities, assistant.platform_account_sessions, assistant.platform_login_attempts, assistant.platform_account_audit, assistant.platform_accounts",
                );
            if (owns) await lease.query("SELECT pg_advisory_unlock(74102832)");
            lease.release();
            await pool.end();
        }
    },
);
