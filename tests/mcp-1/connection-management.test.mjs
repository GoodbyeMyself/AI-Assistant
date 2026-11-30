/** 验证连接management的行为与边界。 */

import { MockIdentityProvider } from "../helpers/mock-identity.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { McpConnectionService } from "../../apps/agent-server/dist/modules/mcp/connection-service.js";
import {
    MemoryMcpConnectionRepository,
    PostgresMcpConnectionRepository,
} from "../../apps/agent-server/dist/modules/mcp/connection-repository.js";
import { readHttpMcpDeploymentConfig } from "../../apps/agent-server/dist/composition/http-mcp-bootstrap.js";
import { discoverMcpTools } from "../../packages/mcp-client-runtime/dist/index.js";
import { createAgentApplication } from "../../apps/agent-server/dist/composition/create-application.js";
import { createApiHandler } from "../../apps/agent-server/dist/http/api.js";
import { FakeStreamingChatModel } from "@langchain/core/utils/testing";
import { randomUUID } from "node:crypto";
import { McpAccountBindings } from "../../apps/agent-server/dist/modules/mcp/accounts/service.js";
import { McpCredentialCipher } from "../../apps/agent-server/dist/modules/mcp/accounts/crypto.js";

const admin = {
    id: "admin",
    tenantId: "tenant",
    displayName: "Admin",
    authorizationRef: "test",
    permissionScopes: ["platform:admin"],
    authorizedObjectIds: [],
};
const user = { ...admin, id: "user", permissionScopes: [] };

/** 提供输入。 */
const input = (revision = 0) => ({
    revision,
    serverId: "business-mcp",
    name: "业务测试连接",
    endpoint: "https://mcp.example.com/mcp",
    authProfileId: "public",
});
const definitions = ["read_item", "delete_item"].map((name, index) => ({
    name,
    description: name,
    inputSchema: { type: "object", properties: {} },
    outputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: index === 0, destructiveHint: index === 1 },
    _meta: {
        "com.deep-agents.platform/governance": {
            protocolVersion: "1",
            riskLevel: index === 0 ? "read" : "destructive",
        },
    },
}));
const candidates = await discoverMcpTools(
    { listTools: async () => ({ tools: definitions }) },
    { serverId: "business-mcp" },
);

/** 提供fixture。 */
async function fixture(options = {}) {
    const service = new McpConnectionService(
        options.repository ?? new MemoryMcpConnectionRepository(),
        options.environment ?? {},
        options.seed ?? (() => undefined),
        options.discover ?? (async () => candidates),
        options.now,
        options.discoverSkills,
    );
    await service.initialize();
    return service;
}

test("appending and revoking one tool preserve other approvals", async () => {
    let now = 10000;
    const service = await fixture({ now: () => now });
    await service.save(input(), admin);
    const first = await service.test("business-mcp", { revision: 1 }, admin);
    await service.approve(
        "business-mcp",
        {
            revision: 1,
            discoveryId: first.discoveryId,
            toolNames: ["read_item"],
        },
        admin,
    );
    now += 4000;
    const second = await service.test("business-mcp", { revision: 2 }, admin);
    const appended = await service.approve(
        "business-mcp",
        {
            revision: 2,
            discoveryId: second.discoveryId,
            toolNames: ["delete_item"],
            append: true,
        },
        admin,
    );
    assert.equal(appended.connections[0].approvals.length, 2);
    const revoke = { revision: 3, toolName: "delete_item" };
    await assert.rejects(service.revokeTools("business-mcp", revoke, user), { code: "FORBIDDEN" });
    const updated = await service.revokeTools("business-mcp", revoke, admin);
    assert.deepEqual(
        updated.connections[0].approvals.map((tool) => tool.toolName),
        ["read_item"],
    );
    assert.equal(updated.connections[0].enabled, true);
});

test("connection test status follows principal, result, expiry and current configuration", async () => {
    let now = 10000;
    let fail = false;
    const service = await fixture({
        now: () => now,
        discover: async () => {
            if (fail) throw new Error("test failure");
            return candidates;
        },
    });
    await service.save(input(), admin);
    const review = await service.test("business-mcp", { revision: 1 }, admin);
    // 新连接尚未启用，测试成功也不能改变启停状态或审批。
    assert.equal(service.list(admin).connections[0].status, "disabled");
    assert.equal(service.list(admin).connections[0].approvals.length, 0);
    await service.approve(
        "business-mcp",
        { revision: 1, discoveryId: review.discoveryId, toolNames: [candidates[0].name] },
        admin,
    );
    await service.setEnabled("business-mcp", { revision: 2, enabled: true }, admin);
    now += 4000;
    await service.test("business-mcp", { revision: 3 }, admin);
    assert.equal(service.list(admin).connections[0].status, "ready");
    assert.equal(service.list({ ...admin, id: "unrelated" }).connections[0].status, "disconnected");
    now += 4000;
    fail = true;
    await assert.rejects(service.test("business-mcp", { revision: 3 }, admin));
    assert.equal(service.list(admin).connections[0].status, "unavailable");
    now += 600001;
    assert.equal(service.list(admin).connections[0].status, "disconnected");
});

test("audit proxy is closed without reading personal or service business credentials", async () => {
    const service = await fixture();
    assert.throws(() => service.protectionAudit({}, user), { code: "FORBIDDEN" });
    assert.throws(() => service.protectionAuditSources(user), { code: "FORBIDDEN" });
    assert.throws(() => service.retryProtectionAuditSource("business-mcp", user), {
        code: "FORBIDDEN",
    });
    await assert.rejects(service.protectionAudit({}, admin), { code: "AUDIT_PIPELINE_NOT_READY" });
});

test("address and token connection stores encrypted credentials and resets approvals on change", async () => {
    let stored;
    const query = async (sql, parameters) => {
        if (sql.startsWith("SELECT record"))
            return { rows: stored ? [{ record: structuredClone(stored) }] : [] };
        if (sql.startsWith("INSERT INTO assistant.mcp_configuration"))
            stored = JSON.parse(parameters[1]);
        if (sql.startsWith("UPDATE assistant.mcp_configuration")) {
            assert.equal(stored.revision, parameters[2]);
            stored = JSON.parse(parameters[1]);
        }
        return { rows: [], rowCount: 1 };
    };
    const pool = { query, connect: async () => ({ query, release() {} }) };
    const master = "a".repeat(64);
    const repository = new PostgresMcpConnectionRepository(pool, master);
    const service = await fixture({ repository });
    const value = { ...input(), authProfileId: "access-token", token: "fixture-access-token" };
    const saved = await service.save(value, admin);
    assert.equal(saved.connections[0].tokenConfigured, true);
    assert.equal(JSON.stringify(saved).includes(value.token), false);
    assert.equal(JSON.stringify(stored).includes(value.token), false);
    assert.equal(await service.runtimeConfiguration().readCredential(value.serverId), value.token);
    const restored = await fixture({
        repository: new PostgresMcpConnectionRepository(pool, master),
    });
    assert.equal(await restored.runtimeConfiguration().readCredential(value.serverId), value.token);
    await assert.rejects(
        service.save(
            {
                ...value,
                token: undefined,
                endpoint: "https://other.example/mcp",
                revision: saved.revision,
            },
            admin,
            value.serverId,
        ),
    );
    await service.remove(value.serverId, { revision: saved.revision }, admin);
    assert.equal(Object.keys(stored.tokens).length, 0);
});

const skillEnvironment = {
    ASSISTANT_LOCAL_DEMO: "true",
    MCP_DELEGATION_SECRET: "test-only-delegation-".repeat(4),
};

test("current-user ignores legacy shared tickets and requires each user's own authorization", async () => {
    // 显式构造升级前保存的连接级票证，不能靠新接口再创建此配置。
    const repository = new MemoryMcpConnectionRepository();
    const initialize = repository.initialize.bind(repository);
    repository.initialize = async (seed) => ({
        ...(await initialize(seed)),
        tokens: { "business-mcp": "test-only-legacy-shared-ticket" },
    });
    let discoveryConfiguration;
    const service = await fixture({
        repository,
        environment: { TEST_MANAGEMENT_TOKEN: "test-only-management-ticket".repeat(2) },
        discover: async (configuration) => {
            discoveryConfiguration = configuration;
            assert.equal(configuration.servers[0].authentication, "current-user");
            assert.equal(configuration.servers[0].discoveryTokenEnv, "TEST_MANAGEMENT_TOKEN");
            assert.equal(
                await configuration.readManagementCredential("business-mcp"),
                "test-only-management-ticket".repeat(2),
            );
            return candidates;
        },
        seed: () => ({
            secret: "",
            servers: [
                {
                    serverId: "business-mcp",
                    endpoint: "https://mcp.example.com/mcp",
                    allowedHosts: ["mcp.example.com"],
                    enabled: true,
                    authentication: "current-user",
                    discoveryTokenEnv: "TEST_MANAGEMENT_TOKEN",
                    localDemoHttp: false,
                    approvals: [
                        {
                            toolName: candidates[0].name,
                            schemaDigest: candidates[0].schemaDigest,
                            riskLevel: "read",
                        },
                    ],
                },
            ],
        }),
    });
    const profileId = service.list(admin).connections[0].authProfileId;
    const unchanged = service.runtimeConfiguration();
    assert.equal(unchanged.servers[0].authentication, "current-user");
    const pool = {
        query: async (sql) => {
            if (sql.startsWith("SELECT 1 FROM assistant.platform_account_sessions"))
                return { rowCount: 1, rows: [{}] };
            if (sql.startsWith("SELECT * FROM assistant.mcp_business_credentials"))
                return { rowCount: 0, rows: [] };
            throw new Error("Unexpected database access in test");
        },
    };
    const bindings = new McpAccountBindings(
        pool,
        new McpCredentialCipher("a".repeat(64)),
        () => service.accountTargets(),
        {
            tenantId: "tenant",
            browserOrigins: [],
            hostGrantTargets: [],
            businessCredentialHours: 8,
        },
    );
    const platformUser = { ...user, authorizationRef: "platform-account:test-session" };
    assert.deepEqual((await bindings.forRun(platformUser, randomUUID())).serverIds, []);
    await assert.rejects(
        service.save(
            { ...input(), authProfileId: profileId, token: "test-only-shared-ticket" },
            admin,
            "business-mcp",
        ),
        { code: "MCP_CONFIGURATION_INVALID" },
    );
    const review = await service.test("business-mcp", { revision: 0 }, admin);
    await service.approve(
        "business-mcp",
        { revision: 0, discoveryId: review.discoveryId, toolNames: [candidates[0].name] },
        admin,
    );
    const runtime = service.runtimeConfiguration();
    assert.equal(runtime.servers[0].authentication, "current-user");
    assert.equal(runtime.servers[0].discoveryTokenEnv, "TEST_MANAGEMENT_TOKEN");
    assert.equal(service.list(admin).connections[0].authentication, "current-user");
    assert.equal(service.list(admin).connections[0].tokenConfigured, false);
    assert.deepEqual((await bindings.forRun(platformUser, randomUUID())).serverIds, []);
    assert.equal((await bindings.list(platformUser)).items[0].status, "unbound");
    await assert.rejects(runtime.readCredential("business-mcp"), { code: "MCP_AUTH_REQUIRED" });
    assert.ok(!JSON.stringify(service.list(admin)).includes("test-only-legacy-shared-ticket"));
    // 编辑保存时清除废弃票证；旧发现闭包不能沿用新配置。
    await service.save(
        {
            ...input(1),
            authProfileId: "managed-current-user",
            discoveryToken: "test-only-new-discovery-credential".repeat(2),
        },
        admin,
        "business-mcp",
    );
    await assert.rejects(runtime.readCredential("business-mcp"));
    await assert.rejects(discoveryConfiguration.readManagementCredential("business-mcp"));
    await assert.rejects(service.runtimeConfiguration().readCredential("business-mcp"), {
        code: "MCP_AUTH_REQUIRED",
    });
});

test("admin metadata discovery uses its dedicated credential without granting personal business access", async () => {
    const secret = "test-only-metadata-credential-".repeat(2);
    let received;
    const environment = { TEST_DISCOVERY_CREDENTIAL: secret };
    const service = await fixture({
        environment,
        seed: () => ({
            secret: "",
            servers: [
                {
                    serverId: "business-mcp",
                    endpoint: "https://mcp.example.com/mcp",
                    allowedHosts: ["mcp.example.com"],
                    enabled: false,
                    authentication: "current-user",
                    localDemoHttp: false,
                    discoveryTokenEnv: "TEST_DISCOVERY_CREDENTIAL",
                    approvals: [],
                },
            ],
        }),
        discover: async (configuration) => {
            received = configuration;
            assert.equal(await configuration.readManagementCredential("business-mcp"), secret);
            return candidates;
        },
    });
    await assert.rejects(service.test("business-mcp", { revision: 0 }, user), {
        code: "FORBIDDEN",
    });
    await service.test("business-mcp", { revision: 0 }, admin);
    assert.equal(service.runtimeConfiguration().servers[0].authentication, "current-user");
    assert.equal(
        service.runtimeConfiguration().servers[0].discoveryTokenEnv,
        "TEST_DISCOVERY_CREDENTIAL",
    );
    assert.equal(typeof service.runtimeConfiguration().readManagementCredential, "function");
    assert.equal(service.list(admin).connections[0].tokenConfigured, false);
    assert.ok(!JSON.stringify(service.list(admin)).includes(secret));
    await assert.rejects(received.readCredential("business-mcp"), { code: "MCP_AUTH_REQUIRED" });
    delete environment.TEST_DISCOVERY_CREDENTIAL;
    await assert.rejects(received.readManagementCredential("business-mcp"), {
        code: "MCP_MANAGEMENT_AUTH_REQUIRED",
    });
});

/** 提供技能Seed。 */
const skillSeed = () => ({
    secret: skillEnvironment.MCP_DELEGATION_SECRET,
    servers: [
        {
            serverId: "business-mcp",
            endpoint: "https://mcp.example.com/mcp",
            allowedHosts: ["mcp.example.com"],
            enabled: true,
            authentication: "current-user",
            localDemoHttp: false,
            approvals: [
                {
                    toolName: "read_item",
                    schemaDigest: candidates[0].schemaDigest,
                    riskLevel: "read",
                },
            ],
        },
    ],
});

/** 提供技能Review。 */
const skillReview = () => ({
    catalogDigest: "a".repeat(64),
    skills: [
        {
            name: "read-guide",
            description: "Read-only workflow",
            tools: ["read_item"],
            files: [{ path: "SKILL.md", digest: "b".repeat(64), text: "Reviewed read workflow" }],
        },
        {
            name: "introduction",
            description: "Introduction",
            tools: [],
            files: [{ path: "SKILL.md", digest: "c".repeat(64), text: "Reviewed introduction" }],
        },
        {
            name: "blocked-guide",
            description: "Missing approved dependency",
            tools: ["missing_read"],
            files: [{ path: "SKILL.md", digest: "d".repeat(64), text: "Blocked workflow" }],
        },
    ],
});

/** 提供技能Fixture。 */
const skillFixture = (options) =>
    fixture({
        environment: skillEnvironment,
        seed: skillSeed,
        discoverSkills: async () => skillReview(),
        ...options,
    });

test("revoking one Skill preserves the other approval and the catalog digest", async () => {
    const service = await skillFixture();
    const found = await service.testSkills("business-mcp", { revision: 0 }, admin);
    await service.approveSkills(
        "business-mcp",
        { revision: 0, discoveryId: found.discoveryId, skillNames: ["read-guide", "introduction"] },
        admin,
    );
    const updated = await service.revokeSkills(
        "business-mcp",
        { revision: 1, skillName: "introduction" },
        admin,
    );
    assert.deepEqual(updated.connections[0].skillApproval, {
        catalogDigest: found.catalogDigest,
        skillNames: ["read-guide"],
    });
    const empty = await service.revokeSkills(
        "business-mcp",
        { revision: 2, skillName: "read-guide" },
        admin,
    );
    assert.equal(empty.connections[0].skillApproval, null);
});

test("a suspended Skill approval does not block approving another Skill", async () => {
    let now = 100000;
    const service = await skillFixture({ now: () => now });
    const found = await service.testSkills("business-mcp", { revision: 0 }, admin);
    await service.approveSkills(
        "business-mcp",
        { revision: 0, discoveryId: found.discoveryId, skillNames: ["read-guide"] },
        admin,
    );
    await service.revokeTools("business-mcp", { revision: 1, toolName: "read_item" }, admin);
    now += 4000;
    const fresh = await service.testSkills("business-mcp", { revision: 2 }, admin);
    assert.ok(fresh.blockedNames.includes("read-guide"));
    const updated = await service.approveSkills(
        "business-mcp",
        { revision: 2, discoveryId: fresh.discoveryId, skillNames: ["read-guide", "introduction"] },
        admin,
    );
    assert.deepEqual(updated.connections[0].skillApproval.skillNames, [
        "introduction",
        "read-guide",
    ]);
});

test("Skill review grants nothing; explicit subset persists, revocation survives legacy environment and endpoint changes clear approval", async () => {
    const repository = new MemoryMcpConnectionRepository();
    const service = await skillFixture({ repository });
    const found = await service.testSkills("business-mcp", { revision: 0 }, admin);
    assert.equal(service.runtimeConfiguration().servers[0].skillApproval, null);
    assert.deepEqual(found.blockedNames, ["blocked-guide"]);
    const approved = await service.approveSkills(
        "business-mcp",
        { revision: 0, discoveryId: found.discoveryId, skillNames: ["read-guide"] },
        admin,
    );
    assert.deepEqual(approved.connections[0].skillApproval, {
        catalogDigest: found.catalogDigest,
        skillNames: ["read-guide"],
    });
    const reopened = await skillFixture({ repository });
    assert.deepEqual(reopened.runtimeConfiguration().servers[0].skillApproval.skillNames, [
        "read-guide",
    ]);
    await reopened.revokeSkills("business-mcp", { revision: 1 }, admin);
    const legacyEnvironment = {
        ...skillEnvironment,
        MCP_SKILL_APPROVALS: JSON.stringify([
            {
                serverId: "business-mcp",
                endpoint: "https://mcp.example.com/mcp",
                catalogDigest: found.catalogDigest,
            },
        ]),
    };
    const revoked = await skillFixture({ repository, environment: legacyEnvironment });
    assert.equal(revoked.runtimeConfiguration().servers[0].skillApproval, null);
    const again = await revoked.testSkills("business-mcp", { revision: 2 }, admin);
    await revoked.approveSkills(
        "business-mcp",
        { revision: 2, discoveryId: again.discoveryId, skillNames: ["introduction"] },
        admin,
    );
    await revoked.save(
        { ...input(3), endpoint: "https://changed.example.com/mcp" },
        admin,
        "business-mcp",
    );
    assert.equal(revoked.list(admin).connections[0].skillApproval, null);
    assert.equal(revoked.list(admin).connections[0].enabled, false);
});

test("Skill approvals bind administrator, tenant, revision, selected dependencies, expiry and freshly reviewed bytes", async () => {
    let now = 100000;
    let review = skillReview();
    const service = await skillFixture({
        now: () => now,
        discoverSkills: async () => structuredClone(review),
    });
    await assert.rejects(service.testSkills("business-mcp", { revision: 0 }, user), {
        code: "FORBIDDEN",
    });
    await assert.rejects(service.approveSkills("business-mcp", {}, user), { code: "FORBIDDEN" });
    await assert.rejects(service.revokeSkills("business-mcp", {}, user), { code: "FORBIDDEN" });
    const found = await service.testSkills("business-mcp", { revision: 0 }, admin);
    const payload = { revision: 0, discoveryId: found.discoveryId, skillNames: ["read-guide"] };
    await assert.rejects(service.approveSkills("business-mcp", payload, { ...admin, id: "other" }));
    await assert.rejects(
        service.approveSkills("business-mcp", payload, { ...admin, tenantId: "other" }),
    );
    for (const skillNames of [["invented"], ["blocked-guide"], ["read-guide", "read-guide"]])
        await assert.rejects(
            service.approveSkills("business-mcp", { ...payload, skillNames }, admin),
        );
    review.skills[0].files[0].text = "Unreviewed changed bytes";
    await assert.rejects(service.approveSkills("business-mcp", payload, admin), /变化/);
    assert.equal(service.list(admin).connections[0].skillApproval, null);
    now += 600001;
    await assert.rejects(service.approveSkills("business-mcp", payload, admin), /失效/);
    const fresh = await service.testSkills("business-mcp", { revision: 0 }, admin);
    await service.setEnabled("business-mcp", { revision: 0, enabled: false }, admin);
    await assert.rejects(
        service.approveSkills(
            "business-mcp",
            { ...payload, discoveryId: fresh.discoveryId },
            admin,
        ),
        { code: "MCP_CONFIGURATION_CONFLICT" },
    );
});

test("Skill discovery sanitizes errors, rejects unsupported auth and cannot publish after removal or failed persistence", async () => {
    const unsupported = await fixture();
    await unsupported.save(input(), admin);
    await assert.rejects(
        unsupported.testSkills("business-mcp", { revision: 1 }, admin),
        /当前用户/,
    );
    const broken = await skillFixture({
        discoverSkills: async () => {
            throw Error("private-token-internal-error");
        },
    });
    await assert.rejects(
        broken.testSkills("business-mcp", { revision: 0 }, admin),
        (error) =>
            error.code === "MCP_SKILL_DISCOVERY_FAILED" && !error.message.includes("private-token"),
    );
    let finish;
    const late = await skillFixture({
        discoverSkills: () =>
            new Promise((resolve) => {
                finish = resolve;
            }),
    });
    const pending = late.testSkills("business-mcp", { revision: 0 }, admin);
    await late.remove("business-mcp", { revision: 0 }, admin);
    finish(skillReview());
    await assert.rejects(pending, { code: "MCP_CONFIGURATION_CONFLICT" });
    const repository = new MemoryMcpConnectionRepository();
    const durable = await skillFixture({ repository });
    const found = await durable.testSkills("business-mcp", { revision: 0 }, admin);
    repository.save = async () => {
        throw Error("storage unavailable");
    };
    await assert.rejects(
        durable.approveSkills(
            "business-mcp",
            { revision: 0, discoveryId: found.discoveryId, skillNames: ["introduction"] },
            admin,
        ),
    );
    assert.equal(durable.list(admin).connections[0].skillApproval, null);
});

test("Skill HTTP review, approval and revoke are admin-only, no-store and revision-bound", async () => {
    const service = await skillFixture();
    const app = await createAgentApplication({
        identity: new MockIdentityProvider(),
        model: new FakeStreamingChatModel({ responses: [] }),
    });
    const handler = createApiHandler({
        identity: app.identity,
        service: app.service,
        mcpManagement: service,
    });

    /** 请求当前状态。 */
    const request = (action, method, payload, token = "mock-token-admin") =>
        handler(
            new Request(`http://localhost/api/v1/mcp/connections/business-mcp/${action}`, {
                method,
                headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
                body: JSON.stringify(payload),
            }),
        );
    try {
        for (const [action, method] of [
            ["skills-test", "POST"],
            ["skills-approval", "POST"],
            ["skills-approval", "DELETE"],
        ]) {
            assert.equal((await request(action, method, {}, "invalid")).status, 401);
            assert.equal((await request(action, method, {}, "mock-token-user-a")).status, 403);
        }
        const response = await request("skills-test", "POST", { revision: 0 });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        const found = await response.json();
        const approved = await request("skills-approval", "POST", {
            revision: 0,
            discoveryId: found.discoveryId,
            skillNames: ["introduction"],
        });
        assert.equal(approved.status, 200);
        assert.deepEqual((await approved.json()).connections[0].skillApproval.skillNames, [
            "introduction",
        ]);
        assert.equal((await request("skills-approval", "DELETE", { revision: 0 })).status, 409);
        assert.equal((await request("skills-approval", "DELETE", { revision: 1 })).status, 200);
    } finally {
        await app.dispose();
    }
});

test("Skill discovery cannot approve another connection and late approval cannot undo revocation", async () => {
    const original = skillSeed();
    const service = await skillFixture({
        seed: () => ({
            ...original,
            servers: [original.servers[0], { ...original.servers[0], serverId: "other-mcp" }],
        }),
    });
    const found = await service.testSkills("business-mcp", { revision: 0 }, admin);
    await assert.rejects(
        service.approveSkills(
            "other-mcp",
            { revision: 0, discoveryId: found.discoveryId, skillNames: ["introduction"] },
            admin,
        ),
        /失效/,
    );
    let calls = 0;
    let finish;
    const late = await skillFixture({
        discoverSkills: async () => {
            if (++calls === 1) return skillReview();
            return new Promise((resolve) => {
                finish = resolve;
            });
        },
    });
    const pendingReview = await late.testSkills("business-mcp", { revision: 0 }, admin);
    const approval = late.approveSkills(
        "business-mcp",
        { revision: 0, discoveryId: pendingReview.discoveryId, skillNames: ["introduction"] },
        admin,
    );
    await late.revokeSkills("business-mcp", { revision: 0 }, admin);
    finish(skillReview());
    await assert.rejects(approval, { code: "MCP_CONFIGURATION_CONFLICT" });
    assert.equal(late.runtimeConfiguration().servers[0].skillApproval, null);
});

test("document-only MCP can enable an approved introduction without granting any tools", async () => {
    const initial = skillSeed();
    const service = await skillFixture({
        seed: () => ({
            ...initial,
            servers: [{ ...initial.servers[0], enabled: false, approvals: [] }],
        }),
    });
    const found = await service.testSkills("business-mcp", { revision: 0 }, admin);
    assert.ok(found.blockedNames.includes("read-guide"));
    const approved = await service.approveSkills(
        "business-mcp",
        { revision: 0, discoveryId: found.discoveryId, skillNames: ["introduction"] },
        admin,
    );
    assert.equal(approved.connections[0].enabled, true);
    assert.deepEqual(approved.connections[0].approvals, []);
    await service.setEnabled("business-mcp", { revision: 1, enabled: false }, admin);
    await service.setEnabled("business-mcp", { revision: 2, enabled: true }, admin);
});

test("administrator saves disabled connection, discovers without granting tools, approves subset and manages lifecycle", async () => {
    let discoveries = 0;
    const service = await fixture({
        discover: async () => {
            discoveries++;
            return candidates;
        },
    });
    assert.equal((await service.save(input(), admin)).connections[0].enabled, false);
    assert.equal(service.runtimeConfiguration().servers[0].approvals.length, 0);
    await assert.rejects(
        service.setEnabled("business-mcp", { revision: 1, enabled: true }, admin),
        {
            code: "MCP_CONFIGURATION_INVALID",
        },
    );
    const found = await service.test("business-mcp", { revision: 1 }, admin);
    assert.equal(discoveries, 1);
    assert.ok(found.tools.every((t) => !t.approved));
    assert.equal(service.runtimeConfiguration().servers[0].enabled, false);
    const approved = await service.approve(
        "business-mcp",
        { revision: 1, discoveryId: found.discoveryId, toolNames: ["read_item"] },
        admin,
    );
    assert.equal(approved.connections[0].enabled, true);
    assert.deepEqual(
        approved.connections[0].approvals.map((t) => t.toolName),
        ["read_item"],
    );
    await assert.rejects(
        service.approve(
            "business-mcp",
            { revision: 2, discoveryId: found.discoveryId, toolNames: ["delete_item"] },
            admin,
        ),
    );
    await service.setEnabled("business-mcp", { revision: 2, enabled: false }, admin);
    await service.setEnabled("business-mcp", { revision: 3, enabled: true }, admin);
    await service.save(
        { ...input(4), endpoint: "https://different.example.com/mcp" },
        admin,
        "business-mcp",
    );
    assert.equal(service.list(admin).connections[0].enabled, false);
    assert.equal(service.list(admin).connections[0].approvals.length, 0);
    await service.remove("business-mcp", { revision: 5 }, admin);
    assert.deepEqual(service.runtimeConfiguration().servers, []);
});

test("all control-plane operations enforce administrator permissions", async () => {
    let calls = 0;
    const service = await fixture({
        discover: async () => {
            calls++;
            return candidates;
        },
    });
    assert.throws(() => service.list(user), { code: "FORBIDDEN" });
    for (const operation of [
        () => service.save(input(), user),
        () => service.test("missing", { revision: 0 }, user),
        () => service.approve("missing", {}, user),
        () => service.setEnabled("missing", {}, user),
        () => service.remove("missing", {}, user),
    ])
        await assert.rejects(operation, { code: "FORBIDDEN" });
    assert.equal(calls, 0);
});

test("credential profiles bind destination and hide environment references; public targets cannot request credentials", async () => {
    const environment = {
        MCP_AUTH_PROFILES: JSON.stringify([
            {
                id: "service-auth",
                label: "受控服务凭证",
                origin: "https://trusted.example.com",
                authentication: "bearer",
                bearerTokenEnv: "PRIVATE_SERVICE_SECRET",
            },
        ]),
        PRIVATE_SERVICE_SECRET: "never-expose-this",
    };
    const service = await fixture({ environment });
    await assert.rejects(service.save({ ...input(), bearerTokenEnv: "DEEPSEEK_API_KEY" }, admin), {
        code: "MCP_CONFIGURATION_INVALID",
    });
    await assert.rejects(
        service.save({ ...input(), endpoint: "http://127.0.0.1:8080/mcp" }, admin),
    );
    await assert.rejects(service.save({ ...input(), authProfileId: "service-auth" }, admin), {
        code: "MCP_CONFIGURATION_INVALID",
    });
    await assert.rejects(
        service.save(
            {
                ...input(),
                endpoint: "https://user:password@trusted.example.com/mcp",
                authProfileId: "service-auth",
            },
            admin,
        ),
    );
    await assert.rejects(
        service.save(
            {
                ...input(),
                endpoint: "https://trusted.example.com/mcp",
                authProfileId: "service-auth",
            },
            admin,
        ),
        { code: "MCP_CONFIGURATION_INVALID" },
    );
    const serialized = JSON.stringify(service.list(admin));
    assert.equal(serialized.includes("PRIVATE_SERVICE_SECRET"), false);
    assert.equal(serialized.includes("never-expose-this"), false);
});

test("administrator can move a managed MCP and update its independent discovery credential", async () => {
    const firstToken = "discovery-a".repeat(4);
    const secondToken = "discovery-b".repeat(4);
    const discovered = [];
    let now = 100000;
    const service = await fixture({
        now: () => now,
        discover: async (config) => {
            const server = config.servers[0];
            discovered.push([
                server.endpoint,
                await config.readManagementCredential(server.serverId),
            ]);
            await assert.rejects(config.readCredential(server.serverId));
            return candidates;
        },
    });
    const first = { ...input(), authProfileId: "managed-current-user", discoveryToken: firstToken };
    const saved = await service.save(first, admin);
    assert.equal(saved.connections[0].discoveryTokenConfigured, true);
    assert.ok(!JSON.stringify(saved).includes(firstToken));
    await service.test(first.serverId, { revision: 1 }, admin);
    const moved = { ...first, revision: 1, endpoint: "http://new-internal-mcp:3200/api/mcp" };
    await assert.rejects(
        service.save({ ...moved, discoveryToken: undefined }, admin, first.serverId),
    );
    const updated = await service.save(
        { ...moved, discoveryToken: secondToken },
        admin,
        first.serverId,
    );
    assert.equal(updated.connections[0].enabled, false);
    assert.equal(service.runtimeConfiguration().servers[0].managedNetwork, true);
    assert.deepEqual(updated.connections[0].approvals, []);
    now += 4000;
    await service.test(first.serverId, { revision: 2 }, admin);
    assert.deepEqual(discovered, [
        [first.endpoint, firstToken],
        [moved.endpoint, secondToken],
    ]);
});

test("existing approved config is imported once and survives reopening; deleted connections are not reimported", async () => {
    const repository = new MemoryMcpConnectionRepository();

    /** 提供seed。 */
    const seed = () =>
        readHttpMcpDeploymentConfig({
            MCP_HTTP_SERVERS: JSON.stringify([
                {
                    serverId: input().serverId,
                    endpoint: input().endpoint,
                    name: "原有连接",
                    enabled: true,
                    authentication: "none",
                    allowedHosts: ["mcp.example.com"],
                    approvals: [
                        {
                            toolName: "read_item",
                            schemaDigest: candidates[0].schemaDigest,
                            riskLevel: "read",
                        },
                    ],
                },
            ]),
        });
    const service = await fixture({ repository, seed });
    assert.equal(service.runtimeConfiguration().servers[0].approvals.length, 1);
    await service.remove("business-mcp", { revision: 0 }, admin);
    const reopened = await fixture({
        repository,
        seed: () => {
            throw Error("Must not read bootstrap again");
        },
    });
    assert.deepEqual(reopened.list(admin).connections, []);
    assert.equal(reopened.list(admin).revision, 1);
});

test("discovery approval is bound to principal, exact configuration, current revision and expiry", async () => {
    let now = 100000;
    const service = await fixture({ now: () => now });
    await service.save(input(), admin);
    const found = await service.test("business-mcp", { revision: 1 }, admin);
    const approval = { revision: 1, discoveryId: found.discoveryId, toolNames: ["delete_item"] };
    await assert.rejects(service.approve("business-mcp", approval, { ...admin, id: "other" }));
    await assert.rejects(
        service.approve("business-mcp", { ...approval, toolNames: ["invented"] }, admin),
    );
    now += 600001;
    await assert.rejects(service.approve("business-mcp", approval, admin));
    const fresh = await service.test("business-mcp", { revision: 1 }, admin);
    await service.save({ ...input(1), name: "已修改" }, admin, "business-mcp");
    await assert.rejects(
        service.approve("business-mcp", { ...approval, discoveryId: fresh.discoveryId }, admin),
        { code: "MCP_CONFIGURATION_CONFLICT" },
    );
});

test("late discovery cannot grant tools after removal, failures are sanitized, and failed persistence never publishes", async () => {
    let finish;
    const service = await fixture({
        discover: () =>
            new Promise((resolve) => {
                finish = resolve;
            }),
    });
    await service.save(input(), admin);
    const pending = service.test("business-mcp", { revision: 1 }, admin);
    await service.remove("business-mcp", { revision: 1 }, admin);
    finish(candidates);
    await assert.rejects(pending, { code: "MCP_CONFIGURATION_CONFLICT" });
    const broken = await fixture({
        discover: async () => {
            throw Error("secret-token-and-internal-address");
        },
    });
    await broken.save(input(), admin);
    await assert.rejects(
        broken.test("business-mcp", { revision: 1 }, admin),
        (error) =>
            error.code === "MCP_CONNECTION_FAILED" && !error.message.includes("secret-token"),
    );
    const repository = new MemoryMcpConnectionRepository();
    const durable = await fixture({ repository });
    repository.save = async () => {
        throw Error("Database unavailable");
    };
    await assert.rejects(durable.save(input(), admin));
    assert.equal(durable.list(admin).revision, 0);
    assert.deepEqual(durable.runtimeConfiguration().servers, []);
});

test("HTTP management endpoints enforce auth, reject malformed input, persist edits and honor revision conflicts", async () => {
    const service = await fixture();
    const app = await createAgentApplication({
        identity: new MockIdentityProvider(),
        model: new FakeStreamingChatModel({ responses: [] }),
    });
    const handler = createApiHandler({
        identity: app.identity,
        service: app.service,
        mcpManagement: service,
    });

    /** 请求当前状态。 */
    const request = (path = "", method = "GET", token = "mock-token-admin", payload) =>
        handler(
            new Request(`http://localhost/api/v1/mcp/connections${path}`, {
                method,
                headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
                ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
            }),
        );
    try {
        assert.equal((await request("", "GET", "invalid")).status, 401);
        assert.equal((await request("", "GET", "mock-token-user-a")).status, 403);
        assert.equal((await request("", "POST", "mock-token-user-a", input())).status, 403);
        assert.equal((await request("", "POST", "mock-token-admin", input())).status, 201);
        assert.equal(
            (await request("/business-mcp", "PUT", "mock-token-admin", input())).status,
            409,
        );
        const result = await request();
        assert.equal(result.headers.get("cache-control"), "no-store");
        assert.equal((await result.json()).connections[0].enabled, false);
        assert.equal(
            (
                await request("/business-mcp/state", "POST", "mock-token-admin", {
                    revision: 1,
                    enabled: true,
                })
            ).status,
            400,
        );
        const found = await (
            await request("/business-mcp/test", "POST", "mock-token-admin", { revision: 1 })
        ).json();
        assert.equal(
            (
                await request("/business-mcp/approval", "POST", "mock-token-admin", {
                    revision: 1,
                    discoveryId: found.discoveryId,
                    toolNames: ["read_item"],
                })
            ).status,
            200,
        );
        assert.equal(
            (await request("/business-mcp", "DELETE", "mock-token-admin", { revision: 2 })).status,
            200,
        );
    } finally {
        await app.dispose();
    }
});

test("HTTP application starts with an empty MCP registry and accepts administrator configuration", async () => {
    const app = await createAgentApplication({
        identity: new MockIdentityProvider(),
        model: new FakeStreamingChatModel({ responses: [] }),
        managedMcp: {
            environment: {
                MCP_HTTP_SERVERS: JSON.stringify([
                    {
                        serverId: "legacy-mcp",
                        endpoint: input().endpoint,
                        allowedHosts: ["mcp.example.com"],
                        approvals: [],
                    },
                ]),
            },
        },
    });
    try {
        assert.deepEqual(app.mcpManagement.list(admin).connections, []);
        const saved = await app.mcpManagement.save(input(), admin);
        assert.equal(saved.connections[0].serverId, "business-mcp");
        assert.equal(saved.connections[0].enabled, false);
    } finally {
        await app.dispose();
    }
});

test("missing management credentials cannot fall back to a personal business ticket", async () => {
    let configuration;
    const service = await fixture({
        seed: () => ({
            secret: "",
            servers: [
                {
                    serverId: "business-mcp",
                    endpoint: "https://mcp.example.com/mcp",
                    allowedHosts: ["mcp.example.com"],
                    enabled: true,
                    authentication: "current-user",
                    localDemoHttp: false,
                    approvals: [],
                },
            ],
        }),
        discover: async (config) => {
            configuration = config;
            await config.readManagementCredential("business-mcp");
            return candidates;
        },
    });
    await assert.rejects(service.test("business-mcp", { revision: 0 }, admin), {
        code: "MCP_MANAGEMENT_AUTH_REQUIRED",
    });
    assert.equal(configuration.readCurrentUserDiscoveryCredential, undefined);
    await assert.rejects(service.runtimeConfiguration().readCredential("business-mcp"), {
        code: "MCP_AUTH_REQUIRED",
    });
});
