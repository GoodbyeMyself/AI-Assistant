import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { PlatformAccountService } from "../../apps/agent-server/dist/modules/identity/accounts/service.js";
import { hashPassword } from "../../apps/agent-server/dist/modules/identity/accounts/password.js";
const require = createRequire(new URL("../../apps/agent-server/package.json", import.meta.url));
const databaseUrl = process.env.PLATFORM_ACCOUNTS_TEST_DATABASE_URL;
if (databaseUrl && !decodeURIComponent(new URL(databaseUrl).pathname).endsWith("_accounts_test"))
  throw new Error("Use an empty, dedicated *_accounts_test database only.");
const request = (cookie) =>
  new Request("http://localhost/api/v1/auth/session", {
    headers: {
      ...(cookie ? { cookie: cookie.split(";")[0] } : {}),
      origin: "http://localhost:8080",
      "x-platform-request": "1",
    },
  });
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
      owns = (await lease.query("SELECT pg_try_advisory_lock(74102832) AS locked")).rows[0].locked;
      assert.equal(owns, true, "Do not share a running platform database");
      assert.equal(
        (await pool.query("SELECT to_regclass('assistant.platform_accounts') AS table_name"))
          .rows[0].table_name,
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
      await assert.rejects(accounts.list({ ...admin, authorizationRef: "http:business-admin" }), {
        code: "FORBIDDEN",
      });
      await assert.rejects(accounts.setDisabled(admin.id, true, admin), { code: "INVALID_INPUT" });
      const metadata = await accounts.list(admin);
      assert.ok(!JSON.stringify(metadata).includes("scrypt"));
      assert.ok(!JSON.stringify(metadata).includes("password"));
      const sessions = await pool.query("SELECT digest FROM assistant.platform_account_sessions");
      assert.ok(
        sessions.rows.every(
          (row) => !adminCookie.includes(row.digest) && !userCookie.includes(row.digest),
        ),
      );
      const restarted = new PlatformAccountService(pool, { ...config, bootstrapAdmin: undefined });
      await restarted.setup();
      assert.equal((await restarted.authenticate(request(userCookie))).id, user.id);
      await accounts.resetPassword(user.id, { password: "test-reset-password-123" }, admin);
      await assert.rejects(accounts.authenticate(request(userCookie)), { code: "UNAUTHENTICATED" });
      userCookie = await accounts.login(
        { username: "user1", password: "test-reset-password-123" },
        mutation(),
      );
      await accounts.setDisabled(user.id, true, admin);
      await assert.rejects(accounts.authenticate(request(userCookie)), { code: "UNAUTHENTICATED" });
      await assert.rejects(
        accounts.login({ username: "user1", password: "test-reset-password-123" }, mutation()),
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
        await assert.rejects(accounts.authenticate(request(cookie)), { code: "UNAUTHENTICATED" });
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
      await assert.rejects(accounts.authenticate(request(newCookie)), { code: "UNAUTHENTICATED" });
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
          "DROP TABLE IF EXISTS assistant.platform_account_sessions, assistant.platform_login_attempts, assistant.platform_account_audit, assistant.platform_accounts",
        );
      if (owns) await lease.query("SELECT pg_advisory_unlock(74102832)");
      lease.release();
      await pool.end();
    }
  },
);
