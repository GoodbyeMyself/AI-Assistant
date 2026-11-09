/** 验证 token-usage 的行为与边界。 */

import { MockIdentityProvider } from "../helpers/mock-identity.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { AIMessageChunk } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { FakeStreamingChatModel } from "@langchain/core/utils/testing";
import { tool } from "@langchain/core/tools";
import {
    readTokenUsage,
    UsageCollector,
} from "../../apps/agent-server/dist/modules/usage/usage-collector.js";
import { MemoryUsageRepository } from "../../apps/agent-server/dist/modules/usage/usage-repository.js";
import { UsageService } from "../../apps/agent-server/dist/modules/usage/usage-service.js";
import { createAgentApplication } from "../../apps/agent-server/dist/composition/create-application.js";

const admin = {
    id: "admin",
    tenantId: "tenant",
    displayName: "Admin",
    permissionScopes: ["platform:admin"],
    authorizedObjectIds: [],
    authorizationRef: "test",
};
const user = { ...admin, id: "user", displayName: "User", permissionScopes: [] };
const binding = {
    tenantId: "tenant",
    userId: "user",
    userName: "User",
    source: "conversation",
    modelId: "deepseek",
    modelVersion: "deepseek@1",
    modelName: "DeepSeek",
    provider: "deepseek",
    model: "test-model",
};
const dates = { from: "2026-09-28", to: "2026-10-31" };

/** 提供输出。 */
const output = (usage) => ({ generations: [[{ message: { usage_metadata: usage } }]] });

/** 提供setup。 */
async function setup() {
    const repo = new MemoryUsageRepository();
    const service = new UsageService(repo);
    await service.initialize();
    return { repo, service };
}

/** 提供insert。 */
async function insert(repo, fields = {}) {
    const r = {
        ...binding,
        id: randomUUID(),
        startedAt: "2026-10-25T00:00:00.000Z",
        outcome: "running",
        ...fields,
    };
    await repo.start(r);
    await repo.finish({
        ...r,
        outcome: "succeeded",
        inputTokens: 10,
        outputTokens: 3,
        totalTokens: 13,
        ...fields,
    });
    return r;
}

test("provider usage is normalized once; cache and reasoning are subsets, not estimated or duplicated", () => {
    const usage = {
        input_tokens: 100,
        output_tokens: 20,
        total_tokens: 120,
        input_token_details: { cache_read: 80 },
        output_token_details: { reasoning: 5 },
    };
    const response = output(usage);
    response.generations[0].push(response.generations[0][0]);
    response.llmOutput = {
        tokenUsage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
    };
    assert.deepEqual(readTokenUsage(response), {
        inputTokens: 100,
        outputTokens: 20,
        totalTokens: 120,
        cachedInputTokens: 80,
        reasoningTokens: 5,
    });
    assert.deepEqual(
        readTokenUsage({
            llmOutput: {
                usage: {
                    prompt_tokens: 100,
                    completion_tokens: 20,
                    total_tokens: 120,
                    prompt_cache_hit_tokens: 60,
                },
            },
        }),
        { inputTokens: 100, outputTokens: 20, totalTokens: 120, cachedInputTokens: 60 },
    );
    assert.deepEqual(
        readTokenUsage({
            llmOutput: {
                estimatedTokenUsage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
            },
        }),
        {},
    );
    assert.deepEqual(
        readTokenUsage(output({ input_tokens: 10, output_tokens: 5, total_tokens: 9 })),
        {},
    );
    assert.deepEqual(
        readTokenUsage(output({ input_tokens: -1, output_tokens: 5, total_tokens: 4 })),
        {},
    );
    assert.deepEqual(
        readTokenUsage(output({ input_tokens: 0, output_tokens: 0, total_tokens: 0 })),
        {
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
        },
    );
});

test("callback deduplicates terminal/chunk events and stores no message, key or raw error", async () => {
    const { repo, service } = await setup();
    const c = new UsageCollector(repo, binding);
    const id = randomUUID();
    await c.handleChatModelStart({}, [[{ content: "private prompt with secret" }]], id);
    const usage = { input_tokens: 10, output_tokens: 3, total_tokens: 13 };
    c.handleLLMNewToken("secret", { prompt: 0, completion: 0 }, id, undefined, undefined, {
        chunk: { message: { usage_metadata: usage } },
    });
    await c.handleLLMEnd(output(usage), id);
    await c.handleLLMEnd(output(usage), id);
    await c.finalize();
    const report = await service.report({}, user);
    assert.equal(report.totals.calls, 1);
    assert.equal(report.totals.totalTokens, 13);
    assert.equal(JSON.stringify(report).includes("private prompt"), false);
    assert.equal(JSON.stringify(report).includes("secret"), false);
});

test("failed, cancelled and incomplete calls retain known usage or explicit unknown", async () => {
    const { repo, service } = await setup(),
        c = new UsageCollector(repo, binding),
        ids = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of ids) await c.handleChatModelStart({}, [], id);
    c.handleLLMNewToken("", { prompt: 0, completion: 0 }, ids[0], undefined, undefined, {
        chunk: {
            message: { usage_metadata: { input_tokens: 10, output_tokens: 3, total_tokens: 13 } },
        },
    });
    await c.handleLLMError(Error("upstream secret error"), ids[0]);
    const abort = Error("aborted");
    abort.name = "AbortError";
    await c.handleLLMError(abort, ids[1]);
    await c.finalize();
    const report = await service.report({}, user);
    assert.equal(report.totals.calls, 3);
    assert.equal(report.totals.totalTokens, 13);
    assert.equal(report.totals.unknownCalls, 2);
    assert.equal(report.totals.failedCalls, 2);
    assert.equal(JSON.stringify(report).includes("upstream secret"), false);
});

test("self is the default for admins; platform aggregates require admin and separate tenant user identities", async () => {
    const { repo, service } = await setup();
    await insert(repo);
    await insert(repo, { userId: "admin", userName: "Admin", modelId: "admin-model" });
    await insert(repo, {
        userId: "another",
        userName: "Another",
        modelId: "qwen",
        modelName: "Qwen",
    });
    await insert(repo, { tenantId: "other", userId: "user", userName: "User" });
    for (const principal of [user, admin]) {
        const own = await service.report(dates, principal);
        assert.equal(own.scope, "self");
        assert.equal(own.totals.calls, 1);
        assert.equal(own.modelOptions.length, 1);
        assert.deepEqual(
            own.details.map((r) => [r.tenantId, r.userId]),
            [[principal.tenantId, principal.id]],
        );
        assert.deepEqual(own.userOptions, [{ id: principal.id, name: principal.displayName }]);
        await assert.rejects(
            service.report({ ...dates, scope: "self", userId: "another" }, principal),
            { code: "FORBIDDEN" },
        );
    }
    await assert.rejects(service.report({ ...dates, scope: "platform" }, user), {
        code: "FORBIDDEN",
    });
    const all = await service.report({ ...dates, scope: "platform", pageSize: 1, page: 2 }, admin);
    assert.equal(all.scope, "platform");
    assert.equal(all.totals.calls, 4);
    assert.equal(all.totals.totalTokens, 52);
    assert.equal(
        all.trend.reduce((sum, r) => sum + r.calls, 0),
        4,
    );
    assert.equal(all.details.length, 1);
    assert.equal(all.detailCount, 4);
    assert.equal(all.users.length, 4);
    assert.equal(new Set(all.users.map((r) => r.key)).size, 4);
    assert.equal(all.userOptions.length, 4);
    assert.deepEqual(
        all.userOptions.map((option) => option.id).sort(),
        all.users.map((group) => group.key).sort(),
    );
    const filtered = await service.report({ ...dates, scope: "platform", modelId: "qwen" }, admin);
    assert.equal(filtered.totals.calls, 1);
    assert.equal(filtered.details[0].userId, "another");
});

test("Beijing boundaries and source filters apply to platform history", async () => {
    const { repo, service } = await setup();
    await insert(repo, { startedAt: "2026-10-24T15:59:59.999Z" });
    await insert(repo, { tenantId: "other", startedAt: "2026-10-24T16:00:00.000Z" });
    await insert(repo, { startedAt: "2026-10-25T15:59:59.999Z", source: "connection-test" });
    await insert(repo, { startedAt: "2026-10-25T16:00:00.000Z" });
    const day = await service.report(
        { scope: "platform", from: "2026-10-25", to: "2026-10-25" },
        admin,
    );
    assert.equal(day.totals.calls, 2);
    assert.equal(day.trend[0].key, "2026-10-25");
    const weekly = await service.report(
        { scope: "platform", from: "2026-10-25", to: "2026-10-26", interval: "week" },
        admin,
    );
    assert.deepEqual(
        weekly.trend.map((r) => [r.key, r.calls]),
        [
            ["2026-10-19", 2],
            ["2026-10-26", 1],
        ],
    );
    const monthly = await service.report(
        { scope: "platform", from: "2026-10-25", to: "2026-11-02", interval: "month" },
        admin,
    );
    assert.equal(monthly.trend[1].calls, 0);
    const source = await service.report(
        { scope: "platform", from: "2026-10-25", to: "2026-10-25", source: "connection-test" },
        admin,
    );
    assert.equal(source.totals.calls, 1);
});

test("invalid dates, unbounded ranges and unsupported query parameters are rejected", async () => {
    const { service } = await setup();
    for (const q of [
        { from: "2026-02-30" },
        { from: "2025-01-01", to: "2026-10-25" },
        { from: "2026-10-26", to: "2026-10-25" },
        { interval: "year" },
        { scope: "tenant" },
        { pageSize: 10000 },
        { tenantId: "other" },
    ])
        await assert.rejects(service.report(q, admin), { code: "INVALID_INPUT" });
    const empty = await service.report({ from: "2026-10-25", to: "2026-10-26" }, user);
    assert.equal(empty.totals.calls, 0);
    assert.equal(empty.trend.length, 2);
});

class ReportedUsageModel extends FakeStreamingChatModel {
    delegatedCalls = 0;
    childCalls = 0;

    /** 提供invocationParams。 */
    invocationParams() {
        return { max_tokens: 2048 };
    }

    /** 提供bind工具。 */
    bindTools() {
        return this;
    }

    /** 提供流响应片段。 */
    async *_streamResponseChunks(messages, _options, manager) {
        const hasTool = messages.some((m) => m.getType() === "tool");
        // 服务端会前置可信背景；测试标记位于用户正文末尾，不能整段严格匹配。
        const delegate = messages.some(
            (m) =>
                m.getType() === "human" &&
                typeof m.content === "string" &&
                m.content.endsWith("delegate-root"),
        );
        const plain = messages.some(
            (m) =>
                m.getType() === "human" &&
                typeof m.content === "string" &&
                m.content.endsWith("plain"),
        );
        const call =
            !hasTool && !plain
                ? {
                      id: randomUUID(),
                      name: delegate ? "task" : "platform_read_test",
                      args: delegate
                          ? { description: "plain", subagent_type: "general-purpose" }
                          : {},
                  }
                : undefined;
        if (call?.name === "task") this.delegatedCalls++;
        if (plain) this.childCalls++;

        const chunk = new ChatGenerationChunk({
            text: call ? "" : "模拟完成",
            message: new AIMessageChunk({
                content: call ? "" : "模拟完成",
                ...(call ? { tool_calls: [call] } : {}),
                usage_metadata: { input_tokens: 10, output_tokens: 3, total_tokens: 13 },
            }),
        });
        yield chunk;
        await manager?.handleLLMNewToken(chunk.text, undefined, undefined, undefined, undefined, {
            chunk,
        });
    }

    /** 提供generate。 */
    async _generate() {
        return {
            generations: [
                {
                    text: "模拟摘要",
                    message: new AIMessageChunk({
                        content: "模拟摘要",
                        usage_metadata: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
                    }),
                },
            ],
        };
    }
}

/** 运行Fixture。 */
async function runFixture(message = "tools") {
    const model = new ReportedUsageModel({});
    const app = await createAgentApplication({
        identity: new MockIdentityProvider(),
        model,
        modelConfig: { id: "test-model", provider: "mock", model: "usage-test", version: "1" },
        tools: [
            tool(async () => "ok", {
                name: "platform_read_test",
                description: "Technical test only",
                schema: { type: "object", properties: {} },
            }),
        ],
    });
    const session = await app.service.createSession({ mode: "standalone" }, user),
        snapshotId = randomUUID();
    await app.store.saveSnapshot({
        id: snapshotId,
        version: 1,
        ownerId: user.id,
        tenantId: user.tenantId,
        mode: "standalone",
        capturedAt: new Date().toISOString(),
        context: {
            user: { id: user.id, displayName: user.displayName },
            permissions: { scopes: [] },
        },
    });
    const run = await app.service.createRun(
        session.id,
        { message, contextSnapshotId: snapshotId, clientRequestId: randomUUID() },
        user,
    );
    await app.runner.wait(run.id);
    return { app, run, model };
}
test("official Deep Agents counts both model calls around a tool; event replay changes no usage (Mock provider)", async () => {
    const { app, run } = await runFixture();
    try {
        assert.equal((await app.store.requireRun(run.id, user)).status, "completed");
        const report = await app.usage.report({}, user);
        assert.equal(report.totals.calls, 2);
        assert.equal(report.totals.totalTokens, 26);
        await app.store.listEvents(run.id, user);
        assert.equal((await app.usage.report({}, user)).totals.totalTokens, 26);
        assert.ok(report.details.every((r) => r.runId === run.id));
    } finally {
        await app.dispose();
    }
});
test("inherited official callbacks include subagent model calls (Mock provider)", async () => {
    const { app, run, model } = await runFixture("delegate-root");
    try {
        assert.equal((await app.store.requireRun(run.id, user)).status, "completed");
        const report = await app.usage.report({}, user);
        // 先确认真实经过官方委派工具及子模型，再验证回调汇总，防止分支失效被误判为漏计。
        assert.equal(model.delegatedCalls, 1);
        assert.equal(model.childCalls, 1);
        assert.equal(report.totals.calls, 3);
        assert.equal(report.totals.totalTokens, 39);
        assert.ok(report.details.some((r) => r.parentCallId));
    } finally {
        await app.dispose();
    }
});
test("usage HTTP resource authenticates, rejects duplicate filters and protects other users", async () => {
    const app = await createAgentApplication({
        identity: new MockIdentityProvider(),
        model: new ReportedUsageModel({}),
    });
    try {
        assert.equal(
            (await app.handler(new Request("http://local/api/v1/usage/tokens"))).status,
            401,
        );
        const headers = { authorization: "Bearer mock-token-user-a" };
        assert.equal(
            (
                await app.handler(
                    new Request("http://local/api/v1/usage/tokens?userId=other", { headers }),
                )
            ).status,
            403,
        );
        assert.equal(
            (
                await app.handler(
                    new Request("http://local/api/v1/usage/tokens?interval=day&interval=month", {
                        headers,
                    }),
                )
            ).status,
            400,
        );
        assert.equal(
            (
                await app.handler(
                    new Request("http://local/api/v1/usage/tokens?scope=platform", { headers }),
                )
            ).status,
            403,
        );
        const res = await app.handler(new Request("http://local/api/v1/usage/tokens", { headers }));
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("cache-control"), "no-store");
        assert.equal((await res.json()).scope, "self");
    } finally {
        await app.dispose();
    }
});

test("official summarization calls are included in run usage (Mock provider)", async () => {
    class SummaryModel extends ReportedUsageModel {
        /** 提供流响应片段。 */
        async *_streamResponseChunks(_messages, _options, manager) {
            const chunk = new ChatGenerationChunk({
                text: "模拟摘要或回答",
                message: new AIMessageChunk({
                    content: "模拟摘要或回答",
                    usage_metadata: { input_tokens: 10, output_tokens: 3, total_tokens: 13 },
                }),
            });
            yield chunk;
            await manager?.handleLLMNewToken(
                chunk.text,
                undefined,
                undefined,
                undefined,
                undefined,
                {
                    chunk,
                },
            );
        }
    }
    const app = await createAgentApplication({
        identity: new MockIdentityProvider(),
        model: new SummaryModel({}),
        runtimePolicy: {
            contextCompression: {
                triggerTokens: 1,
                keepRecentMessages: 1,
                trimTokensToSummarize: 10000,
            },
        },
    });
    try {
        const session = await app.service.createSession({ mode: "standalone" }, user),
            snapshotId = randomUUID();
        await app.store.saveSnapshot({
            id: snapshotId,
            version: 1,
            ownerId: user.id,
            tenantId: user.tenantId,
            mode: "standalone",
            capturedAt: new Date().toISOString(),
            context: {
                user: { id: user.id, displayName: user.displayName },
                permissions: { scopes: [] },
            },
        });
        for (let index = 0; index < 2; index++) {
            const run = await app.service.createRun(
                session.id,
                {
                    message: "用于压缩验证的长消息。".repeat(30),
                    contextSnapshotId: snapshotId,
                    clientRequestId: "summary-" + index,
                },
                user,
            );
            await app.runner.wait(run.id);
            assert.equal((await app.store.requireRun(run.id, user)).status, "completed");
        }
        const report = await app.usage.report({}, user);
        assert.ok(report.totals.calls >= 3);
        assert.equal(report.totals.knownCalls, report.totals.calls);
    } finally {
        await app.dispose();
    }
});
