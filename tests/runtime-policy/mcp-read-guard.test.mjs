/** 用脚本模型和真实工具工厂验证读取护栏；所有身份和 MCP 返回只在本测试显式注入。 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { AIMessage, AIMessageChunk, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { FakeStreamingChatModel } from "@langchain/core/utils/testing";
import { DynamicStructuredTool } from "@langchain/core/tools";
import {
    createAgentRuntime,
    createMcpReadGuard,
    MCP_READ_GUARD_ARTIFACT,
    MCP_TOOL_ROUTER,
} from "../../packages/agent-runtime/dist/index.js";
import {
    createMcpLangChainTools,
    discoverMcpTools,
    MCP_QUERY_EVIDENCE_ARTIFACT,
} from "../../packages/mcp-client-runtime/dist/index.js";
import {
    AgentRunner,
    AgentService,
    InMemoryAgentStore,
} from "../../apps/agent-server/dist/index.js";

const require = createRequire(
    new URL("../../packages/agent-runtime/package.json", import.meta.url),
);
const { MemorySaver, Command, interrupt } = require("@langchain/langgraph");

class ScriptedReadModel extends FakeStreamingChatModel {
    position = 0;

    /** 保留同一脚本游标，避免每次绑定候选工具后重复第一条响应。 */
    bindTools() {
        return this;
    }

    /** 从固定脚本取响应，额外模型调用视为测试失败。 */
    next(messages) {
        const response = this.responses[this.position++];
        assert.ok(response, "unexpected model call");
        return typeof response === "function" ? response(messages) : response;
    }

    /** 走官方模型接口，驱动中间件与真实工具调用。 */
    async _generate(messages) {
        const message = this.next(messages);
        return { generations: [{ message, text: message.text }] };
    }

    /** 为 Runner 的 messages 流提供官方消息块。 */
    async *_streamResponseChunks(messages) {
        const message = this.next(messages);
        yield new ChatGenerationChunk({
            message: new AIMessageChunk({
                content: message.content,
                tool_calls: message.tool_calls,
            }),
            text: message.text,
        });
    }
}

/** 每次创建可信执行身份；生产无此身份或 Mock 回退。 */
function context(overrides = {}) {
    return {
        executionContextId: randomUUID(),
        contextSnapshotId: randomUUID(),
        runId: randomUUID(),
        principalId: "viewer",
        tenantId: "tenant",
        authorizationRef: "test-only:viewer",
        ...overrides,
    };
}

/** 构建工具调用消息，不通过普通正文冒充调用。 */
function call(name, args, id = randomUUID()) {
    return new AIMessage({ content: "", tool_calls: [{ name, args, id }] });
}

/** 使用实际发现与工厂逻辑，测试客户端仅统计调用与返回受控数据。 */
async function fixture(readResult) {
    const calls = [];
    const client = {
        listTools: async () => ({
            tools: ["inspect", "change"].map((name) => ({
                name,
                description: name === "inspect" ? "查询资料" : "修改资料",
                inputSchema: {
                    type: "object",
                    properties: {
                        query: { type: "string" },
                        options: { type: "object", additionalProperties: true },
                    },
                    required: ["query"],
                    additionalProperties: false,
                },
                outputSchema: { type: "object", additionalProperties: true },
                annotations: {
                    readOnlyHint: name === "inspect",
                    destructiveHint: false,
                },
                _meta: {
                    "com.deep-agents.platform/governance": {
                        protocolVersion: "1",
                        riskLevel: name === "inspect" ? "read" : "write",
                    },
                },
            })),
        }),
        callTool: async (request) => {
            calls.push(request);
            if (request.name === "inspect" && readResult) return readResult;
            return { content: [], structuredContent: { items: [], revision: calls.length } };
        },
    };
    let approvals = 0;
    const tools = createMcpLangChainTools({
        client,
        approvedTools: await discoverMcpTools(client, { serverId: "test-system" }),
        approveWrite: () => {
            approvals++;
            return "a".repeat(64);
        },
    });
    return { tools, read: tools[0], write: tools[1], calls, approvals: () => approvals };
}

/** 通过官方 Agent 调用执行脚本，输出真实 ToolMessage。 */
async function execute(f, responses, ctx = context()) {
    const model = new ScriptedReadModel({ sleep: 0, responses });
    const result = await createAgentRuntime({ model, tools: f.tools }).invoke(
        { messages: [new HumanMessage("按请求查询资料")] },
        { context: ctx },
    );
    return result.messages.filter((m) => ToolMessage.isInstance(m));
}

test("official agent emits a failed read without evidence when structured content is missing", async () => {
    const f = await fixture({ content: [] });
    const id = randomUUID();
    const [message] = await execute(f, [
        call(f.read.name, { query: "x" }, id),
        new AIMessage("查询没有返回可引用结果。"),
    ]);
    assert.equal(message.status, "error");
    assert.equal(message.tool_call_id, id);
    assert.equal(message.artifact?.[MCP_QUERY_EVIDENCE_ARTIFACT], undefined);
    assert.equal(f.calls.length, 1);
});

test("official agent turns a generic MCP read error into a failed message without evidence", async () => {
    const f = await fixture({ isError: true, content: [{ type: "text", text: "remote failure" }] });
    const [message] = await execute(f, [
        call(f.read.name, { query: "x" }),
        new AIMessage("查询没有返回可引用结果。"),
    ]);
    assert.equal(message.status, "error");
    assert.doesNotMatch(message.content, /remote failure/);
    assert.equal(message.artifact?.[MCP_QUERY_EVIDENCE_ARTIFACT], undefined);
    assert.equal(f.calls.length, 1);
});

test("same-run canonical arguments point to one genuine evidence result; empty arrays are not errors", async () => {
    const f = await fixture();
    const messages = await execute(f, [
        call(f.read.name, { query: "x", options: { a: 1, b: 2 } }),
        call(f.read.name, { options: { b: 2, a: 1 }, query: "x" }),
        new AIMessage("完成"),
    ]);
    assert.equal(f.calls.length, 1);
    const original = messages.find((m) => m.artifact?.[MCP_QUERY_EVIDENCE_ARTIFACT]);
    const blocked = messages.find((m) => m.artifact?.[MCP_READ_GUARD_ARTIFACT]);
    assert.equal(blocked.artifact[MCP_READ_GUARD_ARTIFACT].reason, "duplicate_read");
    assert.equal(blocked.status, "error");
    assert.ok(
        blocked.text.includes(original.artifact[MCP_QUERY_EVIDENCE_ARTIFACT].evidence.referenceId),
    );
    assert.equal(messages.filter((m) => m.artifact?.[MCP_QUERY_EVIDENCE_ARTIFACT]).length, 1);
    assert.equal(blocked.artifact[MCP_QUERY_EVIDENCE_ARTIFACT], undefined);
});

test("different arguments and JSON array order execute distinct reads", async () => {
    const f = await fixture();
    await execute(f, [
        call(f.read.name, { query: "x", options: { list: [1, 2] } }),
        call(f.read.name, { query: "x", options: { list: [2, 1] } }),
        call(f.read.name, { query: "y" }),
        new AIMessage("完成"),
    ]);
    assert.equal(f.calls.length, 3);
});

test("parallel identical reads execute once; suppressed calls never mint evidence", async () => {
    const f = await fixture();
    const first = call(f.read.name, { query: "x" });
    first.tool_calls.push({ name: f.read.name, args: { query: "x" }, id: randomUUID() });
    const messages = await execute(f, [first, new AIMessage("完成")]);
    assert.equal(f.calls.length, 1);
    assert.ok(
        messages.some(
            (m) => m.artifact?.[MCP_READ_GUARD_ARTIFACT]?.reason === "parallel_duplicate_read",
        ),
    );
    assert.equal(messages.filter((m) => m.artifact?.[MCP_QUERY_EVIDENCE_ARTIFACT]).length, 1);
});

test("schema failures can be corrected; three failing steps stop further guessing", async () => {
    const f = await fixture();
    const corrected = await execute(f, [
        call(f.read.name, {}),
        call(f.read.name, { query: "corrected" }),
        new AIMessage("完成"),
    ]);
    assert.equal(corrected[0].status, "error");
    assert.equal(f.calls.length, 1);
    const limited = await execute(f, [
        call(f.read.name, {}),
        call(f.read.name, { query: 1 }),
        call(f.read.name, { query: false }),
        call(f.read.name, { query: "too-late" }),
        new AIMessage("完成"),
    ]);
    assert.equal(f.calls.length, 1);
    const decision = limited.find((m) => m.artifact?.[MCP_READ_GUARD_ARTIFACT])?.artifact[
        MCP_READ_GUARD_ARTIFACT
    ];
    assert.equal(decision.reason, "read_error_limit");
    assert.equal(decision.count, 3);
});

test("parallel validation failures count as one step rather than three", async () => {
    const f = await fixture();
    const batch = call(f.read.name, {});
    batch.tool_calls.push(
        { name: f.read.name, args: { query: 1 }, id: randomUUID() },
        { name: f.read.name, args: { query: false }, id: randomUUID() },
    );
    await execute(f, [batch, call(f.read.name, { query: "valid" }), new AIMessage("完成")]);
    assert.equal(f.calls.length, 1);
});

test("a successful read resets consecutive validation failures", async () => {
    const f = await fixture();
    const messages = await execute(f, [
        call(f.read.name, {}),
        call(f.read.name, { query: 1 }),
        call(f.read.name, { query: "first-success" }),
        call(f.read.name, {}),
        call(f.read.name, { query: 1 }),
        call(f.read.name, { query: "second-success" }),
        new AIMessage("完成"),
    ]);
    assert.equal(f.calls.length, 2);
    assert.ok(
        !messages.some((m) => m.artifact?.[MCP_READ_GUARD_ARTIFACT]?.reason === "read_error_limit"),
    );
});

test("shared agent does not reuse reads across fresh requests, identities or execution scopes", async () => {
    const f = await fixture();
    const model = new ScriptedReadModel({
        sleep: 0,
        responses: Array.from({ length: 6 }, () => [
            call(f.read.name, { query: "x" }),
            new AIMessage("完成"),
        ]).flat(),
    });
    const agent = createAgentRuntime({ model, tools: f.tools, checkpointer: new MemorySaver() });
    const ctx = context();
    const thread = randomUUID();
    for (const next of [
        ctx,
        context(),
        { ...ctx, principalId: "another" },
        { ...ctx, tenantId: "another" },
        { ...ctx, authorizationRef: "revoked-and-renewed" },
        { ...ctx, executionContextId: randomUUID() },
    ]) {
        await agent.invoke(
            { messages: [new HumanMessage("重新查询")] },
            {
                configurable: { thread_id: thread },
                context: next,
            },
        );
    }
    assert.equal(f.calls.length, 6);
});

test("writes always reach approval and execution, and invalidate prior read observations", async () => {
    const f = await fixture();
    await execute(f, [
        call(f.read.name, { query: "x" }),
        call(MCP_TOOL_ROUTER, { group: "write", query: "change", offset: 0 }),
        call(f.write.name, { query: "x" }),
        call(f.write.name, { query: "x" }),
        call(MCP_TOOL_ROUTER, { group: "query", query: "inspect", offset: 0 }),
        call(f.read.name, { query: "x" }),
        new AIMessage("完成"),
    ]);
    assert.equal(f.approvals(), 2);
    assert.equal(f.calls.filter((c) => c.name === "change").length, 2);
    assert.equal(f.calls.filter((c) => c.name === "inspect").length, 2);
});

test("missing trusted scope disables deduplication; cancellation and backend failures propagate", async () => {
    const f = await fixture();
    await execute(
        f,
        [
            call(f.read.name, { query: "x" }),
            call(f.read.name, { query: "x" }),
            new AIMessage("完成"),
        ],
        { executionContextId: "minimal", contextSnapshotId: "snapshot" },
    );
    assert.equal(f.calls.length, 2);
    const guard = createMcpReadGuard(f.tools);
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    const request = {
        tool: f.read,
        toolCall: { name: f.read.name, args: { query: "x" }, id: randomUUID() },
        state: { messages: [new HumanMessage("查询")] },
        runtime: { context: context(), signal: controller.signal },
    };
    await assert.rejects(() =>
        guard.wrapToolCall(request, () => {
            calls++;
        }),
    );
    assert.equal(calls, 0);
    const failure = new Error("backend denied or unavailable");
    await assert.rejects(
        () =>
            guard.wrapToolCall({ ...request, runtime: { context: context() } }, () => {
                throw failure;
            }),
        (error) => error === failure,
    );
});

test("trimmed messages, missing results and changed schema digests fall back to real execution", async () => {
    const f = await fixture();
    const ctx = context();
    const original = (
        await execute(f, [call(f.read.name, { query: "x" }), new AIMessage("完成")], ctx)
    )[0];
    for (const history of [[], [new ToolMessage({ ...original, content: "结果已卸载" })]]) {
        const model = new ScriptedReadModel({
            sleep: 0,
            responses: [call(f.read.name, { query: "x" }), new AIMessage("完成")],
        });
        await createAgentRuntime({ model, tools: f.tools }).invoke(
            { messages: history },
            { context: ctx },
        );
    }
    f.read.metadata.assistantMcpSchemaDigest = "changed";
    const model = new ScriptedReadModel({
        sleep: 0,
        responses: [call(f.read.name, { query: "x" }), new AIMessage("完成")],
    });
    await createAgentRuntime({ model, tools: f.tools }).invoke(
        { messages: [original] },
        { context: ctx },
    );
    assert.equal(f.calls.length, 4);
});

test("historical observations alone cannot cross identity, Run, snapshot or permission boundaries", async () => {
    const f = await fixture();
    const ctx = context();
    const original = (
        await execute(f, [call(f.read.name, { query: "x" }), new AIMessage("完成")], ctx)
    )[0];
    for (const overrides of [
        { runId: randomUUID() },
        { executionContextId: randomUUID() },
        { principalId: "other" },
        { tenantId: "other" },
        { authorizationRef: "new-grant" },
        { contextSnapshotId: randomUUID() },
        { permissionScopes: ["test:changed"] },
    ]) {
        const model = new ScriptedReadModel({
            sleep: 0,
            responses: [call(f.read.name, { query: "x" }), new AIMessage("完成")],
        });
        await createAgentRuntime({ model, tools: f.tools }).invoke(
            { messages: [original] },
            { context: { ...ctx, ...overrides } },
        );
    }
    assert.equal(f.calls.length, 8);
});

test("bounded lookback does not reuse a source that has fallen outside the retained window", async () => {
    const f = await fixture();
    const ctx = context();
    const original = (
        await execute(f, [call(f.read.name, { query: "x" }), new AIMessage("完成")], ctx)
    )[0];
    const model = new ScriptedReadModel({
        sleep: 0,
        responses: [call(f.read.name, { query: "x" }), new AIMessage("完成")],
    });
    await createAgentRuntime({ model, tools: f.tools }).invoke(
        {
            messages: [
                original,
                ...Array.from({ length: 128 }, () => new AIMessage("历史过程说明")),
            ],
        },
        { context: ctx },
    );
    assert.equal(f.calls.length, 2);
});

test("execution changes on checkpoint resume do not revive a previous read", async () => {
    const f = await fixture();
    const ctx = context();
    const checkpoint = new MemorySaver();
    const config = { configurable: { thread_id: randomUUID() }, context: ctx };
    const pause = new DynamicStructuredTool({
        name: "platform_test_pause",
        description: "test-only pause",
        schema: { type: "object", properties: {} },
        func: async () => {
            interrupt({ testOnly: true });
            return "resumed";
        },
    });
    const model = new ScriptedReadModel({
        sleep: 0,
        responses: [
            call(f.read.name, { query: "x" }),
            call(pause.name, {}),
            call(f.read.name, { query: "x" }),
            new AIMessage("完成"),
        ],
    });
    const agent = createAgentRuntime({
        model,
        tools: [...f.tools, pause],
        checkpointer: checkpoint,
    });
    await agent.invoke({ messages: [new HumanMessage("查询")] }, config);
    assert.ok((await agent.getState(config)).tasks.some((task) => task.interrupts?.length));
    await agent.invoke(new Command({ resume: { approved: true } }), {
        ...config,
        context: { ...ctx, executionContextId: randomUUID() },
    });
    assert.equal(f.calls.length, 2);
});

test("Runner persists only the original evidence and records a failed guard decision without raw arguments", async () => {
    const f = await fixture();
    const model = new ScriptedReadModel({
        sleep: 0,
        responses: [
            call(f.read.name, { query: "x" }),
            call(f.read.name, { query: "x" }),
            new AIMessage("查询完成。"),
        ],
    });
    const agent = createAgentRuntime({ model, tools: f.tools, checkpointer: new MemorySaver() });
    const store = new InMemoryAgentStore();
    const identity = {
        id: "viewer",
        tenantId: "tenant",
        displayName: "Viewer",
        authorizationRef: "test-only:viewer",
        authorizedObjectIds: [],
        permissionScopes: [],
    };
    const session = store.createSession(identity, "standalone", "Read guard test");
    const snapshotId = randomUUID();
    store.saveSnapshot({
        id: snapshotId,
        version: 1,
        ownerId: identity.id,
        tenantId: identity.tenantId,
        mode: "standalone",
        capturedAt: new Date().toISOString(),
        context: {
            user: { id: identity.id, displayName: identity.displayName },
            permissions: { scopes: [] },
        },
    });
    const runner = new AgentRunner(agent, store);
    try {
        const service = new AgentService(store, {}, runner);
        const run = await service.createRun(
            session.id,
            { message: "查询资料", contextSnapshotId: snapshotId, clientRequestId: randomUUID() },
            identity,
        );
        await runner.wait(run.id);
        const events = store.listEvents(run.id, identity);
        const finished = store.requireRun(run.id, identity);
        assert.equal(
            finished.status,
            "completed",
            JSON.stringify({
                errorCode: finished.errorCode,
                failure: events.find((event) => event.type === "run.failed")?.data,
                modelSteps: model.position,
            }),
        );
        assert.equal(events.filter((event) => event.type === "evidence.added").length, 1);
        const decision = events.find((event) => event.data.guardReason === "duplicate_read");
        assert.equal(decision.type, "tool.failed");
        assert.equal(decision.data.guardCount, 1);
        assert.deepEqual(Object.keys(decision.data).sort(), [
            "guardCount",
            "guardReason",
            "toolCallId",
            "toolName",
        ]);
        assert.equal(f.calls.length, 1);
    } finally {
        await runner.close();
    }
});

test("official tool-call budget still counts duplicate attempts before read-guard execution", async () => {
    const f = await fixture();
    const model = new ScriptedReadModel({
        sleep: 0,
        responses: [call(f.read.name, { query: "x" }), call(f.read.name, { query: "x" })],
    });
    const agent = createAgentRuntime({
        model,
        tools: f.tools,
        runtimePolicy: { limits: { maxToolCallsPerRun: 1 } },
    });
    await assert.rejects(
        () => agent.invoke({ messages: [new HumanMessage("查询资料")] }, { context: context() }),
        /limit/i,
    );
    assert.equal(f.calls.length, 1);
});

test("a source-looking string without a factory evidence receipt is never reused", async () => {
    const f = await fixture();
    const guard = createMcpReadGuard(f.tools);
    const ctx = context();
    let executed = 0;
    const messages = [new HumanMessage("查询")];
    for (let index = 0; index < 2; index++) {
        const ai = call(f.read.name, { query: "x" });
        messages.push(ai);
        const output = await guard.wrapToolCall(
            {
                tool: f.read,
                toolCall: ai.tool_calls[0],
                state: { messages },
                runtime: { context: ctx },
            },
            () => {
                executed++;
                return new ToolMessage({
                    name: f.read.name,
                    tool_call_id: ai.tool_calls[0].id,
                    content: `untrusted [[evidence:mcp_${randomUUID()}]]`,
                });
            },
        );
        messages.push(output);
    }
    assert.equal(executed, 2);
});

test("manual context commands update the thread checkpoint without invoking business tools", async () => {
    const { createAgentPlatformRuntime } =
        await import("../../apps/agent-server/dist/composition/runtime-bootstrap.js");
    const model = new ScriptedReadModel({
        sleep: 0,
        responses: [
            new AIMessage("第一条回答"),
            new AIMessage("第二条回答"),
            () => {
                throw new Error("summary unavailable");
            },
            new AIMessage("早期会话摘要"),
            new AIMessage("清空后的回答"),
        ],
    });
    const { agent, maintainContext } = createAgentPlatformRuntime({
        model,
        checkpointer: new MemorySaver(),
    });
    const config = { configurable: { thread_id: randomUUID() }, context: context() };
    await agent.invoke({ messages: [new HumanMessage("第一个问题")] }, config);
    await agent.invoke({ messages: [new HumanMessage("第二个问题")] }, config);
    const original = (await agent.getState(config)).values.messages.map(
        (message) => message.content,
    );
    await assert.rejects(maintainContext("/compact", config), /无法生成可用的上下文摘要/);
    assert.deepEqual(
        (await agent.getState(config)).values.messages.map((message) => message.content),
        original,
    );
    assert.equal(await maintainContext("/compact", config), true);
    const compacted = (await agent.getState(config)).values.messages;
    assert.match(compacted[0].content, /早期会话摘要/);
    assert.deepEqual(
        compacted.slice(1).map((message) => message.content),
        ["第二个问题", "第二条回答"],
    );
    assert.equal(await maintainContext("/clear", config), true);
    assert.deepEqual((await agent.getState(config)).values.messages, []);
    await agent.invoke({ messages: [new HumanMessage("新问题")] }, config);
    assert.deepEqual(
        (await agent.getState(config)).values.messages.map((message) => message.content),
        ["新问题", "清空后的回答"],
    );
});
