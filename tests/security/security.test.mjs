/** 验证 security 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
const { ChatOpenAI } = createRequire(
    new URL("../../apps/agent-server/package.json", import.meta.url),
)("@langchain/openai");
import { AIMessage } from "@langchain/core/messages";
import { securityConfigurationSchema } from "../../packages/contracts/dist/index.js";
import { SecurityRepository } from "../../apps/agent-server/dist/modules/security/repository.js";
import { SecurityService } from "../../apps/agent-server/dist/modules/security/service.js";
import { UsageCollector } from "../../apps/agent-server/dist/modules/usage/usage-collector.js";
import { MemoryUsageRepository } from "../../apps/agent-server/dist/modules/usage/usage-repository.js";
import { createAgentApplication, ServiceError } from "../../apps/agent-server/dist/index.js";
import { AssistantApiTransport } from "../../packages/assistant-transport/dist/index.js";
import { BudgetedFakeStreamingChatModel } from "../helpers/budgeted-model.mjs";

const admin = {
    id: "admin",
    tenantId: "tenant-a",
    displayName: "Admin",
    permissionScopes: ["platform:admin"],
    authorizedObjectIds: [],
    authorizationRef: "mock",
};
const user = { ...admin, id: "user-a", permissionScopes: [] };
const other = { ...user, tenantId: "tenant-b" };
const binding = {
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.displayName,
    source: "conversation",
    modelId: "mock",
    modelVersion: "mock@1",
    modelName: "Mock",
    provider: "mock",
    model: "mock",
};

/** 提供setup。 */
async function setup(now) {
    const repository = new SecurityRepository();
    const security = new SecurityService(repository, now);
    await security.initialize();
    return { repository, security };
}

/** 提供configure。 */
async function configure(security, patch, principal = admin) {
    const current = await security.configuration(principal);
    return security.save({ ...current, policy: { ...current.policy, ...patch } }, principal);
}

test("configuration requires admin, bounded strict fields, CAS and tenant-bound overrides", async () => {
    const { security } = await setup();
    await assert.rejects(security.configuration(user), { code: "FORBIDDEN" });
    const first = await security.configuration(admin);
    assert.equal(
        securityConfigurationSchema.safeParse({ revision: 0, policy: { userConcurrency: 6 } })
            .success,
        false,
    );
    assert.equal(first.policy.runsPerMinute, 5);
    assert.equal(first.policy.userConcurrency, 1);
    await security.save({ ...first, policy: { ...first.policy, runsPerMinute: 7 } }, admin);
    await assert.rejects(security.save(first, admin), { code: "SECURITY_CONFIGURATION_CONFLICT" });
    await assert.rejects(configure(security, { maxOutputTokens: 0 }), {
        code: "SECURITY_CONFIGURATION_INVALID",
    });
    await assert.rejects(configure(security, { maxInputBytes: 99999999 }), {
        code: "SECURITY_CONFIGURATION_INVALID",
    });
    await assert.rejects(configure(security, { paused: false, extra: true }), {
        code: "SECURITY_CONFIGURATION_INVALID",
    });
    await assert.rejects(
        configure(security, {
            userOverrides: [{ tenantId: other.tenantId, userId: other.id, dailyTokens: 8000 }],
        }),
        { code: "FORBIDDEN" },
    );
    await configure(security, {
        userOverrides: [{ tenantId: admin.tenantId, userId: user.id, dailyTokens: 8000 }],
    });
    const foreignAdmin = { ...admin, tenantId: other.tenantId };
    assert.deepEqual((await security.configuration(foreignAdmin)).policy.userOverrides, []);
    await configure(security, { runsPerMinute: 8 }, foreignAdmin);
    assert.equal((await security.configuration(admin)).policy.userOverrides.length, 1);
});

test("admission spans sessions, isolates tenants, releases once, rate windows expire", async () => {
    let now = 1800000000000;
    const { security } = await setup(() => now);
    await configure(security, { runsPerMinute: 2, platformConcurrency: 2 });
    const a = await security.acquire(user);
    await assert.rejects(security.acquire(user), { code: "RUN_CONCURRENCY_LIMITED" });
    const b = await security.acquire(other);
    await assert.rejects(security.acquire({ ...user, id: "third" }), {
        code: "RUN_CONCURRENCY_LIMITED",
    });
    a.release();
    a.release();
    b.release();
    const next = await security.acquire(user);
    next.release();
    await assert.rejects(security.acquire(user), { code: "RUN_RATE_LIMITED" });
    now += 60001;
    const after = await security.acquire(user);
    after.release();
    assert.equal((await security.status(admin)).activePlatformRuns, 0);
});

test("concurrent reservations cannot spend one budget twice; settlement is idempotent", async () => {
    const { security } = await setup();
    await configure(security, { userDailyTokens: 5000 });
    const ids = [randomUUID(), randomUUID()];
    const results = await Promise.allSettled(ids.map((id) => security.reserve(id, user, 100, 128)));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(results.find((r) => r.status === "rejected").reason.code, "TOKEN_BUDGET_EXCEEDED");
    const id = ids[results.findIndex((r) => r.status === "fulfilled")];
    assert.equal((await security.status(user)).user.reservedTokens, 4324);
    await security.settle(id, 200);
    await security.settle(id, 200);
    const status = await security.status(user);
    assert.equal(status.user.actualTokens, 200);
    assert.equal(status.user.reservedTokens, 0);
    assert.equal(status.user.chargedTokens, 200);
    assert.equal(status.tenant, undefined);
    assert.equal(status.platform, undefined);
});

test("tenant and deployment caps apply independently, with no user-ID collision", async () => {
    const { security } = await setup();
    await configure(security, {
        userDailyTokens: 100000,
        tenantDailyTokens: 5000,
        platformDailyTokens: 9000,
    });
    await security.reserve(randomUUID(), user, 100, 128);
    await assert.rejects(security.reserve(randomUUID(), { ...user, id: "second" }, 100, 128), {
        code: "TOKEN_BUDGET_EXCEEDED",
    });
    await security.reserve(randomUUID(), other, 100, 128);
    await assert.rejects(
        security.reserve(randomUUID(), { ...other, tenantId: "tenant-c" }, 100, 128),
        { code: "TOKEN_BUDGET_EXCEEDED" },
    );
    assert.equal((await security.status(admin)).platform.chargedTokens, 8648);
});

test("unknown and abandoned usage retains its reservation across recovery; next-day rollover", async () => {
    let now = Date.parse("2026-11-01T15:59:00Z");
    const { security, repository } = await setup(() => now);
    const id = randomUUID();
    await security.reserve(id, user, 100, 128);
    await security.settle(id);
    await security.reserve(randomUUID(), user, 100, 128);
    const restarted = new SecurityService(repository, () => now);
    await restarted.initialize();
    const status = await restarted.status(user);
    assert.equal(status.user.chargedTokens, 8648);
    assert.equal(status.user.unknownTokens, 8648);
    assert.equal(status.user.reservedTokens, 0);
    assert.equal(status.user.unknownCalls, 2);
    // 已计入额度的未知用量在恢复后仍可查询，但不作为全局弹出告警。
    assert.deepEqual(status.alerts, []);
    const adminStatus = await restarted.status(admin);
    assert.equal(adminStatus.platform.unknownCalls, 2);
    assert.deepEqual(adminStatus.alerts, []);
    now += 120000;
    assert.equal((await restarted.status(user)).day, "2026-11-02");
    assert.equal((await restarted.status(user)).user.chargedTokens, 0);
});

test("pause, lower quota, input and output checks apply before the next model call", async () => {
    const { security } = await setup();
    await assert.rejects(security.reserve(randomUUID(), user, 262145, 128), {
        code: "MODEL_INPUT_LIMITED",
    });
    await assert.rejects(security.reserve(randomUUID(), user, 100, 2049), {
        code: "MODEL_OUTPUT_LIMITED",
    });
    await configure(security, { paused: true });
    await assert.rejects(security.acquire(user), { code: "MODEL_CALLS_PAUSED" });
    await assert.rejects(security.reserve(randomUUID(), user, 100, 128), {
        code: "MODEL_CALLS_PAUSED",
    });
    await configure(security, { paused: false, userDailyTokens: 1000 });
    await assert.rejects(security.reserve(randomUUID(), user, 100, 128), {
        code: "TOKEN_BUDGET_EXCEEDED",
    });
});

test("official ChatOpenAI callback blocks BEFORE fetch and settles actual Mock usage", async () => {
    const { security } = await setup();
    let requests = 0;
    const model = new ChatOpenAI({
        apiKey: "mock-not-a-real-key",
        model: "mock",
        maxTokens: 128,
        maxRetries: 0,
        configuration: {
            fetch: async () => {
                requests++;
                return new Response(
                    JSON.stringify({
                        id: "mock-completion",
                        object: "chat.completion",
                        created: 1,
                        model: "mock",
                        choices: [
                            {
                                index: 0,
                                message: { role: "assistant", content: "ok" },
                                finish_reason: "stop",
                            },
                        ],
                        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
                    }),
                    { headers: { "content-type": "application/json" } },
                );
            },
        },
    });
    const repo = new MemoryUsageRepository();

    /** 提供collector。 */
    const collector = () =>
        new UsageCollector(repo, binding, {
            before: (id, payload, extra) =>
                security.reserve(
                    id,
                    user,
                    Buffer.byteLength(JSON.stringify({ payload, extra })),
                    128,
                ),
            after: (id, actual) => security.settle(id, actual),
        });
    await configure(security, { paused: true });
    await assert.rejects(model.invoke("blocked", { callbacks: [collector()] }), /暂停/);
    assert.equal(requests, 0);
    await configure(security, { paused: false });
    const usage = collector();
    await model.invoke("allowed", { callbacks: [usage] });
    await usage.finalize();
    assert.equal(requests, 1);
    assert.equal((await security.status(user)).user.actualTokens, 12);
    assert.equal((await security.status(user)).user.reservedTokens, 0);
});

test("duplicate callback start and error/finalize do not duplicate budget charges", async () => {
    const { security } = await setup();
    let reservations = 0;
    const collector = new UsageCollector(new MemoryUsageRepository(), binding, {
        before: async (id) => {
            reservations++;
            await security.reserve(id, user, 100, 128);
        },
        after: (id, actual) => security.settle(id, actual),
    });
    const id = randomUUID();
    await Promise.all([
        collector.handleChatModelStart({}, [], id),
        collector.handleChatModelStart({}, [], id),
    ]);
    await collector.handleLLMError(new Error("Mock failure"), id);
    await collector.finalize();
    assert.equal(reservations, 1);
    assert.equal((await security.status(user)).user.unknownCalls, 1);
});

/** 提供fixture。 */
async function fixture(app, principal) {
    const session = await app.service.createSession({ mode: "standalone" }, principal);
    const contextSnapshotId = randomUUID();
    await app.store.saveSnapshot({
        id: contextSnapshotId,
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
    return { session, contextSnapshotId };
}

test("HTTP and Transport enforce admin writes, self scope, no-store and dynamic pause", async () => {
    const app = await createAgentApplication({
        model: new BudgetedFakeStreamingChatModel({ responses: [new AIMessage("Mock reply")] }),
        identity: {
            authenticate: async (authorization) => {
                if (authorization === "Bearer admin") return admin;
                if (authorization === "Bearer user") return user;
                throw new ServiceError("UNAUTHENTICATED", "Unauthenticated mock", 401);
            },
            issueTemporaryCredential: () => "mock",
        },
    });
    try {
        /** 提供客户端。 */
        const client = (token) =>
            new AssistantApiTransport({
                apiBaseUrl: "http://mock/api/v1",
                getAccessCredential: () => token,
                fetchImpl: (url, init) => app.handler(new Request(url, init)),
            });
        assert.equal(
            (await app.handler(new Request("http://mock/api/v1/security/status"))).status,
            401,
        );
        const adminClient = client("admin"),
            userClient = client("user");
        await assert.rejects(userClient.getSecurityConfiguration(), { code: "FORBIDDEN" });
        const config = await adminClient.getSecurityConfiguration();
        await assert.rejects(userClient.saveSecurityConfiguration(config), { code: "FORBIDDEN" });
        const f = await fixture(app, user);
        const run = await app.service.createRun(
            f.session.id,
            { message: "hello", contextSnapshotId: f.contextSnapshotId, clientRequestId: "first" },
            user,
        );
        await app.runner.wait(run.id);
        assert.equal((await app.store.requireRun(run.id, user)).status, "completed");
        assert.equal((await userClient.getSecurityStatus()).activeUserRuns, 0);
        await adminClient.saveSecurityConfiguration({
            ...config,
            policy: { ...config.policy, paused: true },
        });
        const response = await app.handler(
            new Request("http://mock/api/v1/security/status", {
                headers: { authorization: "Bearer user" },
            }),
        );
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal((await response.json()).platform, undefined);
        await assert.rejects(
            app.service.createRun(
                f.session.id,
                {
                    message: "blocked",
                    contextSnapshotId: f.contextSnapshotId,
                    clientRequestId: "second",
                },
                user,
            ),
            { code: "MODEL_CALLS_PAUSED" },
        );
    } finally {
        await app.dispose();
    }
});

test("storage failure never permits paid model invocation", async () => {
    const { security, repository } = await setup();
    repository.transaction = async () => {
        throw new Error("Mock unavailable");
    };
    await assert.rejects(security.reserve(randomUUID(), user, 100, 128), /unavailable/);
});
