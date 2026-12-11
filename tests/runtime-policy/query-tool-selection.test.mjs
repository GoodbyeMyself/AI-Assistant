/** 验证 query-tool-selection 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { AIMessage, AIMessageChunk, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { DynamicStructuredTool } from "@langchain/core/tools";
import { FakeStreamingChatModel } from "@langchain/core/utils/testing";
import {
    createAgentRuntime,
    createMcpToolRouting,
    MCP_TOOL_ROUTER,
    QUERY_TOOL_SEARCH,
} from "../../packages/agent-runtime/dist/index.js";
import {
    createMcpLangChainTools,
    discoverMcpTools,
    PLATFORM_GOVERNANCE_META_KEY,
} from "../../packages/mcp-client-runtime/dist/index.js";

const require = createRequire(
    new URL("../../packages/agent-runtime/package.json", import.meta.url),
);
const { MemorySaver, Command, interrupt } = require("@langchain/langgraph");

test("user memory reaches the model without entering the checkpoint", async () => {
    let prompt;
    class MemoryProbeModel extends FakeStreamingChatModel {
        bindTools() {
            return this;
        }

        async _generate(messages) {
            prompt = messages;
            const message = new AIMessage("答复");
            return { generations: [{ message, text: message.text }] };
        }
    }
    const marker = "仅用于本次模型调用的测试记忆";
    const agent = createAgentRuntime({
        model: new MemoryProbeModel({ responses: [new AIMessage("答复")] }),
        checkpointer: new MemorySaver(),
        memoryContext: marker,
    });
    const config = {
        configurable: { thread_id: "user-memory-ephemeral" },
        context: { executionContextId: "memory-test", contextSnapshotId: "snapshot" },
    };
    await agent.invoke({ messages: [new HumanMessage("说明一下")] }, config);
    assert.ok(prompt.some((message) => String(message.content).includes(marker)));
    const state = await agent.getState(config);
    assert.ok(state.values.messages.every((message) => !String(message.content).includes(marker)));
});

// The locked FakeStreamingChatModel repeats responses[0] and bindTools clones it.
// Use a shared script cursor so separate schema bindings and checkpoint resume
// exercise actual successive tool calls rather than silently returning no calls.
class RoutingTestModel extends FakeStreamingChatModel {
    position = 0;
    boundNames = [];

    /** 提供bind工具。 */
    bindTools(tools) {
        this.boundNames.push(tools.map((entry) => entry.name));
        return this;
    }

    /** 提供next响应。 */
    nextResponse() {
        const response = this.responses[this.position++];
        assert.ok(response, "unexpected extra model invocation");
        return response;
    }

    /** 提供generate。 */
    async _generate() {
        const message = this.nextResponse();
        return { generations: [{ message, text: message.text }] };
    }

    /** 提供流响应片段。 */
    async *_streamResponseChunks() {
        const message = this.nextResponse();
        yield new ChatGenerationChunk({
            message: new AIMessageChunk({
                content: message.content,
                tool_calls: message.tool_calls,
            }),
            text: message.text,
        });
    }
}

test("offline evaluation executes approved reads and rejects calls outside its tool list", async () => {
    const calls = [];
    const make = (name, metadata) =>
        new DynamicStructuredTool({
            name,
            description: name,
            metadata,
            schema: { type: "object", properties: {}, additionalProperties: false },
            func: async () => {
                calls.push(name);
                return "done";
            },
        });
    const tools = [
        make("approved_read", { assistantMcpRisk: "read", assistantMcpSchemaDigest: "fixture" }),
        make("approved_write", { assistantMcpRisk: "write", assistantMcpSchemaDigest: "fixture" }),
        make("unverified_read", { assistantMcpRisk: "read" }),
        make("unclassified_tool", {}),
    ];
    const rejected = [
        "approved_write",
        "unverified_read",
        "unclassified_tool",
        "write_file",
        "task",
    ];
    const model = new RoutingTestModel({
        responses: [
            new AIMessage({
                content: "",
                tool_calls: [...rejected, "approved_read"].map((name) => ({
                    name,
                    id: name,
                    args: {},
                })),
            }),
            new AIMessage("done"),
        ],
    });
    const result = await createAgentRuntime({ model, tools, readOnlyEvaluation: true }).invoke(
        { messages: [new HumanMessage("查询资料")] },
        { context: { executionContextId: "evaluation-tools", contextSnapshotId: "snapshot" } },
    );
    assert.deepEqual(calls, ["approved_read"]);
    assert.ok(model.boundNames[0].includes("approved_read"));
    for (const name of rejected) {
        assert.ok(model.boundNames.every((names) => !names.includes(name)));
        assert.ok(
            result.messages.some(
                (message) =>
                    ToolMessage.isInstance(message) &&
                    message.tool_call_id === name &&
                    message.status === "error",
            ),
        );
    }
});

/** 提供fixture。 */
function fixture(prefix = "alpha") {
    const calls = [];

    /** 提供make。 */
    const make = (name, description, risk) =>
        new DynamicStructuredTool({
            name,
            description,
            metadata: risk ? { assistantMcpRisk: risk } : {},
            schema: { type: "object", properties: {}, additionalProperties: false },
            func: async () => {
                calls.push(name);
                return "completed";
            },
        });
    const reads = Array.from({ length: 10 }, (_, i) =>
        make(`${prefix}_lookup_${i}`, `查询资料分组${i}`, "read"),
    );
    reads.push(make(`${prefix}_special`, "查看温度观测概览 temperature observations", "read"));
    const write = make(`${prefix}_change`, "修改资料", "write");
    const remove = make(`${prefix}_remove`, "删除资料", "destructive");
    const platform = make("platform_reference", "平台说明");
    return { reads, write, remove, platform, tools: [...reads, write, remove, platform], calls };
}

/** 提供human。 */
const human = () => new HumanMessage("查明对象后修改它，必要时查看任务说明");

/** 提供完成。 */
function completed(name, args, id = "routing", status = "success") {
    return [
        new AIMessage({ content: "", tool_calls: [{ name, id, args }] }),
        new ToolMessage({ name, content: "tool metadata", tool_call_id: id, status }),
    ];
}

/** 提供capture。 */
async function capture(routing, tools, messages) {
    let captured;
    await routing.middleware.wrapModelCall(
        { tools: [...tools, routing.router, routing.search], messages },
        async (request) => {
            captured = request;
            return new AIMessage("ok");
        },
    );
    return captured;
}

test("factory risk metadata comes from approved governance rather than arbitrary remote metadata", async () => {
    const client = {
        listTools: async () => ({
            tools: [
                {
                    name: "inspect",
                    description: "Inspect item",
                    inputSchema: { type: "object" },
                    outputSchema: { type: "object", properties: {} },
                    annotations: { readOnlyHint: true, destructiveHint: false },
                    _meta: {
                        [PLATFORM_GOVERNANCE_META_KEY]: { protocolVersion: "1", riskLevel: "read" },
                        assistantMcpRisk: "destructive",
                    },
                },
            ],
        }),
    };
    const approvedTools = await discoverMcpTools(client, { serverId: "generic" });
    assert.equal(
        createMcpLangChainTools({ client, approvedTools })[0].metadata.assistantMcpRisk,
        "read",
    );
});

test("initial model receives query candidates immediately and excludes mutations", async () => {
    const f = fixture();
    const routing = createMcpToolRouting(f.tools);
    const first = await capture(routing, f.tools, [human()]);
    assert.equal(first.tools.filter((entry) => f.reads.includes(entry)).length, 6);
    assert.ok(first.tools.includes(f.platform));
    assert.ok(first.tools.includes(routing.router));
    assert.ok(first.tools.includes(routing.search));
    assert.ok(!first.tools.includes(f.write));
    assert.ok(!first.tools.includes(f.remove));
    for (const query of ["查询温度观测", "temperature observations"]) {
        const request = await capture(routing, f.tools, [
            human(),
            ...completed(QUERY_TOOL_SEARCH, { query }),
        ]);
        const reads = request.tools.filter((entry) => f.reads.includes(entry));
        assert.equal(reads.length, 6);
        assert.ok(reads.includes(f.reads.at(-1)));
        assert.ok(!request.tools.includes(f.write));
        assert.ok(!request.tools.includes(f.remove));
        assert.ok(request.tools.includes(f.platform));
    }
    assert.equal(f.calls.length, 0);
});

test("explicit groups expose only matching tools and can switch within the same turn", async () => {
    const f = fixture();
    const routing = createMcpToolRouting(f.tools);
    const messages = [human()];
    for (const [group, expected] of [
        ["write", f.write],
        ["destructive", f.remove],
        ["query", f.reads.at(-1)],
    ]) {
        messages.push(...completed(MCP_TOOL_ROUTER, { group, query: expected.name }, group));
        const request = await capture(routing, f.tools, messages);
        assert.ok(request.tools.includes(expected));
        assert.ok(
            request.tools
                .filter((entry) => f.tools.includes(entry) && entry !== f.platform)
                .every((entry) =>
                    group === "query" ? f.reads.includes(entry) : entry === expected,
                ),
        );
    }
    assert.equal(f.calls.length, 0);
});

test("paging recovers read tools without execution and router searches other groups", async () => {
    const f = fixture();
    const routing = createMcpToolRouting(f.tools);
    const names = new Set();
    for (const offset of [0, 6]) {
        const result = JSON.parse(await routing.search.invoke({ query: "", offset }));
        result.candidates.forEach((entry) => names.add(entry.name));
        assert.equal(result.group, "query");
        assert.ok(result.candidates.every((entry) => !entry.schema && !entry.arguments));
    }
    assert.equal(names.size, f.reads.length);
    assert.equal(f.calls.length, 0);
    const result = JSON.parse(await routing.router.invoke({ group: "write", query: "" }));
    assert.deepEqual(
        result.candidates.map((entry) => entry.name),
        [f.write.name],
    );
    await assert.rejects(routing.router.invoke({ group: "unknown", query: "" }));
    await assert.rejects(routing.search.invoke({ query: "x", offset: -1 }));
});

test("only successful receipts set group; new user resets; business text cannot route", async () => {
    const f = fixture();
    const routing = createMcpToolRouting(f.tools);
    const route = completed(MCP_TOOL_ROUTER, { group: "write", query: "" });
    const cases = [
        [human(), route[0]],
        [human(), ...completed(MCP_TOOL_ROUTER, { group: "write", query: "" }, "failed", "error")],
        [
            human(),
            new ToolMessage({ name: MCP_TOOL_ROUTER, tool_call_id: "unmatched", content: "write" }),
        ],
        [
            human(),
            new ToolMessage({
                name: "business_tool",
                tool_call_id: "business",
                content: JSON.stringify({ group: "write" }),
            }),
        ],
        [human(), ...route, new HumanMessage("现在仅查询")],
    ];
    for (const messages of cases) {
        const request = await capture(routing, f.tools, messages);
        assert.ok(!request.tools.includes(f.write));
        assert.ok(!request.tools.includes(f.remove));
        assert.equal(request.tools.filter((entry) => f.reads.includes(entry)).length, 6);
    }
    const other = fixture("beta");
    const result = JSON.parse(
        await createMcpToolRouting(other.tools).search.invoke({ query: "alpha_special" }),
    );
    assert.ok(result.candidates.every((entry) => entry.name.startsWith("beta_")));
});

test("upstream removed tools stay removed; even small groups route; platform-only agents unchanged", async () => {
    const f = fixture();
    const routing = createMcpToolRouting(f.tools);
    const request = await capture(
        routing,
        f.tools.filter((entry) => entry !== f.write),
        [human(), ...completed(MCP_TOOL_ROUTER, { group: "write", query: "" })],
    );
    assert.ok(!request.tools.includes(f.write));
    assert.ok(createMcpToolRouting([f.write]));
    assert.equal(createMcpToolRouting([f.platform]), undefined);
    for (const name of [MCP_TOOL_ROUTER, QUERY_TOOL_SEARCH])
        assert.throws(() => createMcpToolRouting([...f.tools, { name }]), /conflict/);
});

test("out-of-group calls never reach handler; matching group preserves confirmation handler", async () => {
    const f = fixture();
    const routing = createMcpToolRouting(f.tools);
    let invoked = false;
    const request = {
        toolCall: { name: f.write.name, id: "write", args: {} },
        state: { messages: [human(), ...completed(QUERY_TOOL_SEARCH, { query: "lookup" })] },
    };
    const result = await routing.middleware.wrapToolCall(request, async () => {
        invoked = true;
    });
    assert.equal(result.status, "error");
    assert.equal(invoked, false);
    request.state.messages.push(
        ...completed(MCP_TOOL_ROUTER, { group: "write", query: "" }, "switch"),
    );
    await assert.rejects(
        routing.middleware.wrapToolCall(request, async () => {
            throw new Error("existing write confirmation required");
        }),
        /existing write confirmation/,
    );
});

test("official Deep Agents routes query then write and rebinds group schemas", async () => {
    const f = fixture();

    /** 提供调用。 */
    const call = (name, args, id) =>
        new AIMessage({ content: "", tool_calls: [{ name, id, args }] });
    const model = new RoutingTestModel({
        sleep: 0,
        responses: [
            call(QUERY_TOOL_SEARCH, { query: "alpha_special" }, "search"),
            call("alpha_special", {}, "query"),
            call(MCP_TOOL_ROUTER, { group: "write", query: "alpha_change" }, "route-write"),
            call("alpha_change", {}, "write"),
            new AIMessage("done"),
        ],
    });
    await createAgentRuntime({ model, tools: f.tools }).invoke(
        { messages: [human()] },
        {
            context: { executionContextId: "routing-test", contextSnapshotId: "snapshot" },
        },
    );
    assert.ok(
        model.boundNames.some(
            (names) => names.includes("alpha_special") && !names.includes("alpha_change"),
        ),
    );
    assert.ok(
        model.boundNames.some(
            (names) => names.includes("alpha_change") && !names.includes("alpha_special"),
        ),
    );
    assert.deepEqual(f.calls, ["alpha_special", "alpha_change"]);
});

test("official runtime blocks a mutation attempted from the query group", async () => {
    const f = fixture();
    const model = new RoutingTestModel({
        sleep: 0,
        responses: [
            new AIMessage({
                content: "",
                tool_calls: [{ name: QUERY_TOOL_SEARCH, id: "search", args: { query: "lookup" } }],
            }),
            new AIMessage({
                content: "",
                tool_calls: [{ name: f.write.name, id: "wrong-group", args: {} }],
            }),
            new AIMessage("stopped"),
        ],
    });
    const result = await createAgentRuntime({ model, tools: f.tools }).invoke(
        { messages: [human()] },
        {
            context: { executionContextId: "routing-block-test", contextSnapshotId: "snapshot" },
        },
    );
    assert.equal(f.calls.length, 0);
    assert.ok(
        result.messages.some(
            (message) => message.tool_call_id === "wrong-group" && message.status === "error",
        ),
    );
});

test("count lookup has a direct query schema and executes without a routing prerequisite", async () => {
    const f = fixture();
    const count = new DynamicStructuredTool({
        name: "inspect_record_count",
        description: "查询记录数量、总数 how many records count",
        metadata: { assistantMcpRisk: "read" },
        schema: { type: "object", properties: {}, additionalProperties: false },
        func: async () => {
            f.calls.push("count");
            return "count-result";
        },
    });
    const tools = [...f.tools, count];
    const routing = createMcpToolRouting(tools);
    const message = new HumanMessage("现在我有几个记录");
    const first = await capture(routing, tools, [message]);
    assert.ok(first.tools.includes(count));
    const model = new RoutingTestModel({
        sleep: 0,
        responses: [
            new AIMessage({
                content: "",
                tool_calls: [{ name: count.name, id: "count", args: {} }],
            }),
            new AIMessage("done"),
        ],
    });
    await createAgentRuntime({ model, tools }).invoke(
        { messages: [message] },
        {
            context: { executionContextId: "count-regression", contextSnapshotId: "snapshot" },
        },
    );
    assert.deepEqual(f.calls, ["count"]);
});

test("write routing survives official checkpoint resume without replacing confirmation or replaying a write", async () => {
    for (const approved of [true, false]) {
        let writes = 0;
        const guarded = new DynamicStructuredTool({
            name: "guarded_change",
            description: "Change item after confirmation",
            metadata: { assistantMcpRisk: "write" },
            schema: { type: "object", properties: {}, additionalProperties: false },
            func: async () => {
                const decision = interrupt({ operation: "change" });
                if (!decision.approved) return "rejected";
                writes++;
                return "changed";
            },
        });
        const model = new RoutingTestModel({
            sleep: 0,
            responses: [
                new AIMessage({
                    content: "",
                    tool_calls: [
                        {
                            name: MCP_TOOL_ROUTER,
                            id: "route",
                            args: { group: "write", query: "change" },
                        },
                    ],
                }),
                new AIMessage({
                    content: "",
                    tool_calls: [{ name: guarded.name, id: "change", args: {} }],
                }),
                new AIMessage("done"),
            ],
        });
        const options = { model, tools: [guarded], checkpointer: new MemorySaver() };
        const config = {
            configurable: { thread_id: `route-resume-${approved}` },
            context: { executionContextId: "routing-resume-test", contextSnapshotId: "snapshot" },
        };
        const agent = createAgentRuntime(options);
        await agent.invoke({ messages: [new HumanMessage("修改当前对象")] }, config);
        assert.equal(writes, 0);
        const state = await agent.getState(config);
        assert.ok(state.tasks.some((task) => task.interrupts?.length));
        await createAgentRuntime(options).invoke(new Command({ resume: { approved } }), config);
        assert.equal(writes, approved ? 1 : 0);
    }
});

test("REL-P5 输出工具检索召回评测", async () => {
    const f = fixture();
    const routing = createMcpToolRouting(f.tools);
    const temperature = f.reads.at(-1).name;
    const samples = [
        ["正式用语", "查询温度观测", temperature],
        ["口语", "看看现在热不热", temperature],
        ["口语改写", "查看温度观测概览", temperature],
        ["简称", "温观", temperature],
        ["简称展开", "温度观测概览", temperature],
        ["准确工具名", temperature, temperature],
        ["相近描述", "查询资料分组9", "alpha_lookup_9"],
        ["多轮指代原文", "那它呢", temperature],
        ["多轮补全检索词", "那个温度观测概览", temperature],
        ["无匹配", "火星轨道", null],
        ["只读入口查询写工具", f.write.name, null],
    ];
    const report = [];
    for (const [label, query, expected] of samples) {
        const started = performance.now();
        let offset = 0;
        let calls = 0;
        let rank = null;
        let matches = 0;
        do {
            const page = JSON.parse(await routing.search.invoke({ query, offset }));
            calls++;
            page.candidates.forEach((candidate, index) => {
                assert.ok(f.reads.some((entry) => entry.name === candidate.name));
                if (candidate.matched) matches++;
                if (candidate.name === expected) rank = offset + index + 1;
            });
            offset = page.nextOffset;
        } while (offset !== null);
        report.push({
            label,
            rank,
            top1: expected === null ? null : rank === 1,
            top6: expected === null ? null : rank !== null && rank <= 6,
            matched: matches,
            calls,
            elapsedMs: Number((performance.now() - started).toFixed(2)),
        });
    }
    assert.equal(f.calls.length, 0);
    console.table(report);
    const byLabel = new Map(report.map((entry) => [entry.label, entry]));
    assert.equal(byLabel.get("准确工具名").matched, 1);
    assert.equal(byLabel.get("只读入口查询写工具").matched, 0);
    for (const label of ["正式用语", "准确工具名", "相近描述", "多轮补全检索词"]) {
        assert.equal(byLabel.get(label).rank, 1, label);
    }
    for (const label of ["口语改写", "简称展开", "多轮补全检索词"]) {
        const sample = byLabel.get(label);
        assert.equal(sample.rank, 1, label);
        assert.ok(sample.matched > 0, label);
    }
});
