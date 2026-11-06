/** AUTH-102 配置预检：只读事务、秘密保护与开发环境无旧业务数据依赖。 */

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { inspectAuthConfigurationPreflight } from "../../apps/agent-server/dist/modules/identity/auth-configuration-preflight.js";
import { collectAuthConfigurationPreflight } from "../../apps/agent-server/dist/operations/auth-configuration-preflight.js";

const profile = {
    endpoint: "https://identity.example/me",
    allowedOrigin: "https://identity.example",
    cookieName: "session",
    tenantId: "business-test",
    idPath: "data.id",
    displayNamePath: "data.name",
    statusPath: "data.status",
    activeStatus: "ACTIVE",
};
const input = () => ({
    platformAdminCount: 1,
    activeRuns: 0,
    interruptedRuns: 0,
    profiles: [{ location: "host", value: profile }],
    targets: [{ managementConfigured: true }],
    credentialKeyConfigured: true,
});

test("valid fresh configuration passes static checks without claiming login, network or migration", () => {
    const report = inspectAuthConfigurationPreflight(input());
    assert.equal(report.preflightPassed, true);
    assert.equal(report.mode, "development-fresh");
    assert.equal(report.platformAdminLoginVerified, false);
    assert.equal(report.managementNetworkVerified, false);
    assert.equal(report.businessDataRead, false);
    assert.equal(report.migrationExecuted, false);
});

test("missing administrator, active Runs, invalid profiles and missing management/key configuration block cutover", () => {
    const report = inspectAuthConfigurationPreflight({
        ...input(),
        platformAdminCount: 0,
        activeRuns: 2,
        interruptedRuns: 3,
        credentialKeyConfigured: false,
        targets: [{ managementConfigured: false }],
        profiles: [
            {
                location: "deployment",
                value: { ...profile, allowedOrigin: "https://wrong.example" },
            },
        ],
    });
    assert.deepEqual(report.blockers, [
        "ACTIVE_RUNS",
        "CREDENTIAL_KEY_REQUIRED",
        "MANAGEMENT_CREDENTIAL_MISSING",
        "PLATFORM_ADMIN_MISSING",
        "PROFILE_CONFIGURATION_INVALID",
    ]);
    assert.equal(report.preflightPassed, false);
    assert.equal(report.interruptedRunsRequiringRestart, 3);
});

test("obsolete role fields are rejected and only known field names, never input values, enter the report", () => {
    const secret = "test-only-do-not-print-role-or-token";
    const report = inspectAuthConfigurationPreflight({
        ...input(),
        profiles: [
            {
                location: "host",
                value: {
                    ...profile,
                    adminRoles: [secret],
                    rolePath: secret,
                    traceContentRoles: [secret],
                    token: secret,
                },
            },
        ],
    });
    assert.equal(report.invalidProfiles, 1);
    assert.deepEqual(report.unsupportedFields.host, {
        rolePath: 1,
        adminRoles: 1,
        traceContentRoles: 1,
    });
    assert.ok(!JSON.stringify(report).includes(secret));
    assert.ok(!JSON.stringify(report).includes("identity.example"));
    assert.ok(!JSON.stringify(report).includes("business-test"));
});

/** 显式测试 SQL 替身：任何未声明查询或持久化语句立即失败。 */
function databaseFixture(fail = false, registry = { revision: 0, profiles: [], connections: [] }) {
    const queries = [];
    let released = false;
    const client = {
        query: async (sql) => {
            queries.push(sql);
            if (/^(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)/i.test(sql.trim()))
                throw Error("Unexpected write");
            if (sql.startsWith("BEGIN")) return { rows: [] };
            if (sql.startsWith("SET LOCAL") || sql === "COMMIT" || sql === "ROLLBACK")
                return { rows: [] };
            if (fail) throw Error("test-only-database-secret-must-not-be-logged");
            if (sql.includes("to_regclass"))
                return { rows: [{ accounts: "accounts", runs: "runs", registry: "registry" }] };
            if (sql.includes("FROM assistant.platform_accounts")) return { rows: [{ count: 1 }] };
            if (sql.includes("FROM assistant.runs"))
                return { rows: [{ active: 0, interrupted: 0 }] };
            if (sql.includes("FROM assistant.mcp_configuration"))
                return { rows: [{ record: registry }] };
            throw Error("Unexpected query");
        },
        release: () => {
            released = true;
        },
    };
    return { pool: { connect: async () => client }, queries, released: () => released };
}

test("collector uses a read-only repeatable snapshot and never selects old credential/provider tables", async () => {
    const fixture = databaseFixture();
    const report = await collectAuthConfigurationPreflight(fixture.pool, {
        MODEL_ENCRYPTION_KEY: "a".repeat(64),
    });
    assert.equal(report.preflightPassed, true);
    assert.equal(fixture.queries[0], "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    assert.equal(fixture.queries.at(-1), "COMMIT");
    assert.equal(fixture.released(), true);
    assert.ok(
        !fixture.queries.some((sql) =>
            /mcp_user_bindings|mcp_account_providers|password_hash|SELECT record FROM/.test(sql),
        ),
    );
    assert.ok(!JSON.stringify(report).includes("a".repeat(64)));
});

test("collector rolls back and releases on failure without swallowing the inspection failure", async () => {
    const fixture = databaseFixture(true);
    await assert.rejects(collectAuthConfigurationPreflight(fixture.pool, {}));
    assert.equal(fixture.queries.at(-1), "ROLLBACK");
    assert.equal(fixture.released(), true);
    assert.ok(!fixture.queries.includes("COMMIT"));
});

test("collector checks deployment management references without reading business credentials or exposing secrets", async () => {
    const authProfile = {
        id: "business-auth",
        label: "Business",
        origin: "https://mcp.example",
        authentication: "current-user",
        localDemoHttp: false,
    };
    const registry = {
        revision: 0,
        profiles: [authProfile],
        connections: [
            {
                authProfileId: authProfile.id,
                config: {
                    serverId: "business-mcp",
                    endpoint: "https://mcp.example/mcp",
                    allowedHosts: ["mcp.example"],
                    authentication: "current-user",
                    localDemoHttp: false,
                    enabled: true,
                    approvals: [],
                },
            },
        ],
    };
    const secret = "test-only-management-secret-".repeat(2);
    const environment = {
        MODEL_ENCRYPTION_KEY: "a".repeat(64),
        MCP_AUTH_PROFILES: JSON.stringify([
            { ...authProfile, discoveryTokenEnv: "TEST_MANAGEMENT" },
        ]),
        TEST_MANAGEMENT: secret,
    };
    const valid = await collectAuthConfigurationPreflight(
        databaseFixture(false, registry).pool,
        environment,
    );
    assert.equal(valid.preflightPassed, true);
    assert.ok(!JSON.stringify(valid).includes(secret));
    const invalid = await collectAuthConfigurationPreflight(databaseFixture(false, registry).pool, {
        ...environment,
        TEST_MANAGEMENT: "",
    });
    assert.equal(invalid.managementMissing, 1);
    assert.ok(invalid.blockers.includes("MANAGEMENT_CREDENTIAL_MISSING"));
});

const databaseUrl = process.env.PLATFORM_ACCOUNTS_TEST_DATABASE_URL;
if (databaseUrl && !decodeURIComponent(new URL(databaseUrl).pathname).endsWith("_accounts_test"))
    throw Error("Use a dedicated *_accounts_test database only.");

test(
    "PostgreSQL enforces the preflight transaction as read-only",
    { skip: !databaseUrl },
    async () => {
        const require = createRequire(
            new URL("../../apps/agent-server/package.json", import.meta.url),
        );
        const { Pool } = require("pg");
        const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 10000 });
        try {
            const client = await pool.connect();
            try {
                await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
                assert.equal(
                    (await client.query("SHOW transaction_read_only")).rows[0]
                        .transaction_read_only,
                    "on",
                );
                // 只有确认服务端只读后才验证写拒绝，预期 25006，不能创建任何表。
                await assert.rejects(
                    client.query("CREATE TABLE public.auth_preflight_must_not_exist(id integer)"),
                    { code: "25006" },
                );
            } finally {
                await client.query("ROLLBACK").catch(() => undefined);
                client.release();
            }
        } finally {
            await pool.end();
        }
    },
);
