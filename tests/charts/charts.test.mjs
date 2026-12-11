/** 验证图表的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { AIMessage, AIMessageChunk, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { DynamicStructuredTool } from "@langchain/core/tools";
import { FakeStreamingChatModel } from "@langchain/core/utils/testing";
import {
    assistantViewSchema,
    chartRequestSchema,
    extractChartData,
    CHART_TOOL_NAME,
    CHART_VIEW_ARTIFACT,
    initialAgUiProjectionState,
    projectAssistantEventToAgUi,
} from "../../packages/contracts/dist/index.js";
import {
    createMcpLangChainTools,
    discoverMcpTools,
    MCP_QUERY_EVIDENCE_ARTIFACT,
} from "../../packages/mcp-client-runtime/dist/index.js";
import {
    AgentRunner,
    InMemoryAgentStore,
    createAgentPlatformRuntime,
} from "../../apps/agent-server/dist/index.js";
import { createChartTool } from "../../apps/agent-server/dist/modules/session/execution/chart-tool.js";
import {
    createStatisticsTool,
    deriveStatistics,
} from "../../apps/agent-server/dist/modules/session/execution/statistics-tool.js";
import { buildChartOption } from "../../packages/assistant-ui/dist/view/charts/chart-option.js";
import {
    chatReducer,
    initialChatState,
} from "../../packages/assistant-ui/dist/chat/state/store.js";

const require = createRequire(new URL("../../apps/agent-server/package.json", import.meta.url));
const { ToolNode } = require("@langchain/langgraph/prebuilt");
const principal = {
    id: "chart-viewer",
    tenantId: "chart-tenant",
    displayName: "Viewer",
    permissionScopes: [],
    authorizedObjectIds: [],
    authorizationRef: "mock-auth:chart-viewer",
};
const collectedAt = "2026-10-31T00:00:00Z";
const sourceReferenceId = `mcp_${randomUUID()}`;

/** 请求当前状态。 */
const request = (extra = {}) =>
    chartRequestSchema.parse({
        sourceReferenceId,
        chartType: "bar",
        title: "分类统计",
        rowsPath: ["items"],
        categoryField: "category",
        valueFields: ["count"],
        ...extra,
    });
const result = {
    items: [
        { category: "甲", count: 3 },
        { category: "乙", count: 7 },
    ],
};

test("declarative charts extract exact values for all four types and reject executable/remote options", () => {
    for (const chartType of ["bar", "line", "pie", "donut"]) {
        const data = extractChartData(request({ chartType }), result, collectedAt);
        assert.deepEqual(data.categories, ["甲", "乙"]);
        assert.deepEqual(data.series[0].values, [3, 7]);
        const option = buildChartOption(data, { text: "#111", border: "#ddd", primary: "#1677ff" });
        assert.equal(option.series[0].type, chartType === "donut" ? "pie" : chartType);
        assert.equal(option.tooltip.renderMode, "richText");
        assert.equal(option.tooltip.formatter, undefined);
        if (chartType === "donut") assert.deepEqual(option.series[0].radius, ["42%", "68%"]);
        if (chartType === "line") assert.equal(option.series[0].connectNulls, false);
    }
    for (const extra of [
        { option: { tooltip: { formatter: "<img src=x>" } } },
        { url: "https://example.com/data" },
        { values: [99] },
        { rowsPath: ["__proto__"] },
        { categoryField: "constructor" },
    ])
        assert.equal(chartRequestSchema.safeParse({ ...request(), ...extra }).success, false);
});

test("missing, invalid, circular and oversized data fail closed without coercion or truncation", () => {
    const invalidResults = [
        { items: [] },
        { items: Array.from({ length: 501 }, () => result.items[0]) },
        { items: [{ category: "甲" }] },
        { items: [{ category: "甲", count: "3" }] },
        { items: [{ category: "甲", count: Infinity }] },
        { items: [{ category: {}, count: 3 }] },
        { items: [null] },
    ];
    for (const value of invalidResults)
        assert.throws(() => extractChartData(request(), value, collectedAt));
    const inherited = Object.create({ items: result.items });
    assert.throws(() => extractChartData(request(), inherited, collectedAt));
    for (const count of [null, -1, 0]) {
        assert.throws(() =>
            extractChartData(
                request({ chartType: "pie" }),
                { items: [{ category: "甲", count }] },
                collectedAt,
            ),
        );
    }
    const nulls = extractChartData(
        request({ chartType: "line" }),
        { items: [{ category: "甲", count: null }] },
        collectedAt,
    );
    assert.deepEqual(nulls.series[0].values, [null]);
    assert.throws(() =>
        extractChartData(request({ valueFields: ["count", "count"] }), result, collectedAt),
    );
});

/** 提供sourceFixture。 */
async function sourceFixture(runId = randomUUID()) {
    const client = {
        listTools: async () => ({
            tools: [
                {
                    name: "read_statistics",
                    description: "Read generic category statistics",
                    inputSchema: { type: "object", properties: {}, additionalProperties: false },
                    outputSchema: { type: "object", properties: {}, additionalProperties: true },
                    annotations: { readOnlyHint: true },
                    _meta: {
                        "com.deep-agents.platform/governance": {
                            protocolVersion: "1",
                            riskLevel: "read",
                        },
                    },
                },
            ],
        }),
        callTool: async () => ({ content: [], structuredContent: result }),
        close: async () => {},
    };
    const tools = createMcpLangChainTools({
        client,
        approvedTools: await discoverMcpTools(client, { serverId: "chart-source" }),
    });
    const call = new AIMessage({
        content: "",
        tool_calls: [{ name: tools[0].name, args: {}, id: "query", type: "tool_call" }],
    });
    const output = await new ToolNode(tools).invoke({ messages: [call] }, { context: { runId } });
    const source = output.messages[0];
    return {
        source,
        call,
        runId,
        reference: source.artifact[MCP_QUERY_EVIDENCE_ARTIFACT].evidence.referenceId,
    };
}

/** 提供图表调用。 */
async function chartCall(f, source = f.source, runId = f.runId, args = {}) {
    const call = new AIMessage({
        content: "",
        tool_calls: [
            {
                id: "chart",
                name: CHART_TOOL_NAME,
                args: request({ sourceReferenceId: f.reference, ...args }),
                type: "tool_call",
            },
        ],
    });
    const output = await new ToolNode([createChartTool()]).invoke(
        { messages: [new HumanMessage("画图"), f.call, ...(source ? [source] : []), call] },
        { context: { runId } },
    );
    return { call, message: output.messages[0] };
}

test("official ToolNode injects state/context and rejects stale, modified, missing or text-only evidence", async () => {
    const f = await sourceFixture();
    const good = await chartCall(f);
    const view = good.message.artifact[CHART_VIEW_ARTIFACT].view;
    assert.deepEqual(view.evidenceIds, [f.reference]);
    assert.deepEqual(view.data.series[0].values, [3, 7]);
    for (const [source, runId] of [
        [f.source, randomUUID()],
        [undefined, f.runId],
        [
            new ToolMessage({
                content: f.source.content,
                name: f.source.name,
                tool_call_id: "query",
            }),
            f.runId,
        ],
        [
            new ToolMessage({
                ...f.source,
                content: f.source.content.replace('"count":3', '"count":999'),
            }),
            f.runId,
        ],
    ]) {
        // Pass null to intentionally omit the source (undefined uses the helper default).
        const rejected = await chartCall(f, source ?? null, runId);
        assert.equal(rejected.message.artifact, undefined);
        assert.equal(JSON.parse(rejected.message.content).status, "error");
    }
});

test("统计仅覆盖返回行，按字段和分组确定性计算", () => {
    const input = { sourceReferenceId: `mcp_${randomUUID()}`, rowsPath: ["items"] };
    for (const [operation, value] of [
        ["count", 2],
        ["sum", 10],
        ["avg", 5],
        ["min", 3],
        ["max", 7],
        ["distinct", 2],
    ]) {
        const derived = deriveStatistics(
            {
                ...input,
                operation,
                ...(operation === "count" ? {} : { valueField: "count" }),
            },
            { ...result, total: 100 },
        );
        assert.equal(derived.scope, "returned_rows_only");
        assert.deepEqual(derived.groups, [{ group: null, rowCount: 2, value }]);
    }
    const grouped = deriveStatistics({ ...input, operation: "count", groupBy: "category" }, result);
    assert.deepEqual(
        grouped.groups.map(({ value }) => value),
        [1, 1],
    );
    for (const items of [[], [{}], [{ count: "3" }], [{ count: Number.MAX_SAFE_INTEGER + 1 }]]) {
        assert.throws(() =>
            deriveStatistics({ ...input, operation: "sum", valueField: "count" }, { items }),
        );
    }
    assert.throws(() =>
        deriveStatistics({ ...input, operation: "count" }, { items: Array(501).fill({}) }),
    );
    assert.throws(() =>
        deriveStatistics(
            { ...input, operation: "count", groupBy: "key" },
            {
                items: Array.from({ length: 51 }, (_, key) => ({ key })),
            },
        ),
    );
});

test("统计工具通过官方 ToolNode 校验 Run 与结果摘要", async () => {
    const f = await sourceFixture();
    const statisticsTool = createStatisticsTool();
    const call = new AIMessage({
        content: "",
        tool_calls: [
            {
                id: "statistics",
                name: statisticsTool.name,
                args: { sourceReferenceId: f.reference, rowsPath: ["items"], operation: "count" },
                type: "tool_call",
            },
        ],
    });
    const modified = new ToolMessage({
        ...f.source,
        content: f.source.content.replace('"count":3', '"count":999'),
    });
    for (const [source, runId, status] of [
        [f.source, f.runId, "success"],
        [f.source, randomUUID(), "error"],
        [modified, f.runId, "error"],
    ]) {
        const output = await new ToolNode([statisticsTool]).invoke(
            { messages: [f.call, source, call] },
            { context: { runId } },
        );
        const payload = JSON.parse(output.messages[0].content);
        assert.equal(payload.status, status);
        if (status === "success") {
            assert.equal(payload.statistics.request.sourceReferenceId, f.reference);
            assert.equal(payload.statistics.groups[0].value, 2);
        }
    }
});

/** 运行图表。 */
async function runChart(toolName = CHART_TOOL_NAME, failAfterChart = false, delegate = false) {
    const store = new InMemoryAgentStore();
    const session = store.createSession(principal, "standalone", "Mock chart run");
    const snapshotId = randomUUID();
    store.saveSnapshot({
        id: snapshotId,
        version: 1,
        ownerId: principal.id,
        tenantId: principal.tenantId,
        mode: "standalone",
        capturedAt: collectedAt,
        context: {
            user: { id: principal.id, displayName: principal.displayName },
            permissions: { scopes: [] },
        },
    });
    const { run } = store.createRun({
        principal,
        sessionId: session.id,
        contextSnapshotId: snapshotId,
        clientRequestId: randomUUID(),
        message: "画一个柱形图",
    });
    const f = await sourceFixture(run.id);
    const chart = await chartCall(f);
    const agent = {
        stream: async () =>
            (async function* () {
                if (delegate) {
                    yield [
                        [],
                        [
                            new AIMessage({
                                content: "",
                                tool_calls: [
                                    { name: "task", args: {}, id: "delegate-1", type: "tool_call" },
                                ],
                            }),
                        ],
                    ];
                    yield [
                        ["tools:delegation"],
                        [new AIMessage("nested draft must not become the answer")],
                    ];
                    yield [
                        ["tools:delegation"],
                        [
                            new ToolMessage({
                                content: "done",
                                name: "task",
                                tool_call_id: "delegate-1",
                            }),
                        ],
                    ];
                }
                yield [[], [f.call]];
                yield [["tools:ordinary-query"], [f.source]];
                yield [[], [chart.call]];
                yield [
                    ["tools:ordinary-chart"],
                    [
                        toolName === CHART_TOOL_NAME
                            ? chart.message
                            : new ToolMessage({ ...chart.message, name: toolName }),
                    ],
                ];
                if (failAfterChart) {
                    const error = new Error("step budget exhausted");
                    error.name = "GraphRecursionError";
                    throw error;
                }
                yield [
                    ["model_request:main-model"],
                    [new AIMessage(`已展示查询结果。[[evidence:${f.reference}]]`)],
                ];
            })(),
    };
    const runner = new AgentRunner(agent, store);
    runner.start(run, principal);
    await runner.wait(run.id);
    return { store, session, run, runner };
}

test("runner persists chart, projects AG-UI, deduplicates replay, and restores authorized history", async () => {
    const f = await runChart();
    try {
        assert.equal(f.store.requireRun(f.run.id, principal).status, "completed");
        const events = f.store.listEvents(f.run.id, principal);
        assert.equal(
            events.some((event) => event.type.startsWith("subagent.")),
            false,
        );
        const views = events.filter((event) => event.type === "view.created");
        assert.equal(views.length, 1);
        assert.equal(views[0].data.viewType, "chart.echarts");
        const message = f.store
            .listMessages(f.session.id, principal)
            .find((entry) => entry.role === "assistant");
        assert.deepEqual(message.views[0], views[0].data);
        assert.throws(() => f.store.listMessages(f.session.id, { ...principal, id: "other-user" }));
        assert.throws(() =>
            f.store.listEvents(f.run.id, { ...principal, tenantId: "other-tenant" }),
        );
        let projection = initialAgUiProjectionState;
        let state = chatReducer(initialChatState, {
            type: "submit",
            runId: f.run.id,
            user: {
                id: "user",
                role: "user",
                content: "画图",
                status: "success",
                executionSteps: [],
                evidenceIds: [],
                views: [],
                approvals: [],
            },
            assistant: {
                id: "assistant",
                role: "assistant",
                content: "",
                status: "loading",
                executionSteps: [],
                evidenceIds: [],
                views: [],
                approvals: [],
            },
        });
        for (const source of events) {
            const projected = projectAssistantEventToAgUi(source, projection);
            projection = projected.state;
            for (const event of projected.events) {
                state = chatReducer(state, { type: "event", event });
                state = chatReducer(state, { type: "event", event });
            }
        }
        assert.equal(state.messages.at(-1).views.length, 1);
        assert.deepEqual(state.messages.at(-1).views[0].data.series[0].values, [3, 7]);
    } finally {
        await f.runner.close();
    }
});

test("MCP/other tool names cannot publish the reserved chart artifact", async () => {
    const f = await runChart("mcp_untrusted_chart");
    assert.equal(
        f.store.listEvents(f.run.id, principal).some((event) => event.type === "view.created"),
        false,
    );
    await f.runner.close();
});

class ChartModel extends FakeStreamingChatModel {
    reference;
    step = 0;

    /** 提供bind工具。 */
    bindTools() {
        return this;
    }

    /** 提供generate。 */
    async _generate(messages) {
        const message = this.next(messages);
        return { generations: [{ message, text: message.text }] };
    }

    /** 提供next。 */
    next(messages) {
        if (this.step++ === 0) {
            const source = messages.find(
                (message) =>
                    ToolMessage.isInstance(message) &&
                    message.artifact?.[MCP_QUERY_EVIDENCE_ARTIFACT],
            );
            this.reference = source.artifact[MCP_QUERY_EVIDENCE_ARTIFACT].evidence.referenceId;
            return new AIMessage({
                content: "",
                tool_calls: [
                    {
                        id: "official-chart",
                        name: CHART_TOOL_NAME,
                        args: request({ sourceReferenceId: this.reference }),
                        type: "tool_call",
                    },
                ],
            });
        }
        assert.equal(this.step, 2);
        return new AIMessage("图表已生成。");
    }

    /** 提供流响应片段。 */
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

test("official Deep Agents executes the platform chart tool using injected state (Mock model/MCP)", async () => {
    const f = await sourceFixture();
    const model = new ChartModel({ responses: [] });
    const { agent } = createAgentPlatformRuntime({ model });
    const output = await agent.invoke(
        { messages: [new HumanMessage("绘图"), f.call, f.source] },
        {
            context: {
                runId: f.runId,
                executionContextId: randomUUID(),
                contextSnapshotId: randomUUID(),
            },
        },
    );
    const chart = output.messages.find(
        (message) => ToolMessage.isInstance(message) && message.name === CHART_TOOL_NAME,
    );
    assert.equal(chart.artifact[CHART_VIEW_ARTIFACT].view.viewType, "chart.echarts");
});

test("chart view wire contract rejects misaligned or negative circular series", () => {
    const view = {
        viewId: randomUUID(),
        schemaVersion: "1",
        viewType: "chart.echarts",
        title: "统计",
        evidenceIds: [sourceReferenceId],
        data: extractChartData(request(), result, collectedAt),
    };
    assert.equal(assistantViewSchema.safeParse(view).success, true);
    assert.equal(
        assistantViewSchema.safeParse({
            ...view,
            data: { ...view.data, series: [{ name: "count", values: [1] }] },
        }).success,
        false,
    );
    assert.equal(
        assistantViewSchema.safeParse({
            ...view,
            data: { ...view.data, chartType: "pie", series: [{ name: "count", values: [-1, 3] }] },
        }).success,
        false,
    );
});

test("classification counts returned rows by category rather than plotting numeric identifiers", () => {
    const data = extractChartData(
        request({ aggregation: "count", valueFields: [] }),
        {
            items: [
                { category: "A", id: 31 },
                { category: "A", id: 700 },
                { category: "B", id: 12 },
            ],
        },
        collectedAt,
    );
    assert.deepEqual(data.categories, ["A", "B"]);
    assert.deepEqual(data.series, [{ name: "记录数", values: [2, 1] }]);
    assert.equal(data.aggregation, "count");
    assert.throws(() =>
        extractChartData(
            request({ aggregation: "count", valueFields: ["id"] }),
            result,
            collectedAt,
        ),
    );
    assert.throws(() =>
        extractChartData(request({ aggregation: "none", valueFields: [] }), result, collectedAt),
    );
});

test("graph exhaustion remains failure with a partial chart and a specific public reason", async () => {
    const f = await runChart(CHART_TOOL_NAME, true);
    try {
        assert.equal(f.store.requireRun(f.run.id, principal).status, "failed");
        const events = f.store.listEvents(f.run.id, principal);
        assert.equal(events.at(-1).data.code, "GRAPH_RECURSION_LIMIT");
        assert.equal(events.filter((event) => event.type === "view.created").length, 1);
        assert.equal(
            events.some((event) => event.type === "run.completed"),
            false,
        );
    } finally {
        await f.runner.close();
    }
});

test("subagent steps require actual task calls; nested draft text stays outside the answer", async () => {
    const f = await runChart(CHART_TOOL_NAME, false, true);
    try {
        const events = f.store.listEvents(f.run.id, principal);
        assert.deepEqual(
            events
                .filter((event) => event.type.startsWith("subagent."))
                .map((event) => [event.type, event.data.namespace]),
            [
                ["subagent.started", "task:delegate-1"],
                ["subagent.completed", "task:delegate-1"],
            ],
        );
        assert.equal(
            f.store.listMessages(f.session.id, principal).at(-1).content.includes("nested draft"),
            false,
        );
    } finally {
        await f.runner.close();
    }
});

class ManyStepsChartModel extends ChartModel {
    remaining = 5;

    /** 提供next。 */
    next(messages) {
        if (this.remaining-- > 0)
            return new AIMessage({
                content: "",
                tool_calls: [
                    {
                        name: "platform_roundtrip_probe",
                        args: {},
                        id: `probe-${this.remaining}`,
                        type: "tool_call",
                    },
                ],
            });
        return super.next(messages);
    }
}

test("official multi-round graph reaches chart and final response within bounded runtime policy (Mock)", async () => {
    const f = await sourceFixture();
    const model = new ManyStepsChartModel({ responses: [] });
    const probe = new DynamicStructuredTool({
        name: "platform_roundtrip_probe",
        description: "Mock round trip",
        schema: { type: "object", properties: {}, additionalProperties: false },
        func: async () => "done",
    });
    const { agent, runtimePolicy } = createAgentPlatformRuntime({ model, tools: [probe] });
    const output = await agent.invoke(
        { messages: [new HumanMessage("绘图"), f.call, f.source] },
        {
            context: {
                runId: f.runId,
                executionContextId: randomUUID(),
                contextSnapshotId: randomUUID(),
            },
            recursionLimit: runtimePolicy.limits.recursionLimit,
        },
    );
    assert.equal(output.messages.at(-1).text, "图表已生成。");
    assert.equal(
        output.messages.some((message) => message.artifact?.[CHART_VIEW_ARTIFACT]),
        true,
    );
    assert.equal(runtimePolicy.limits.maxModelCallsPerRun, 10);
    assert.equal(runtimePolicy.limits.maxToolCallsPerRun, 12);
    const limited = createAgentPlatformRuntime({
        model: new ManyStepsChartModel({ responses: [] }),
        tools: [probe],
    });
    await assert.rejects(
        limited.agent.invoke(
            { messages: [new HumanMessage("绘图"), f.call, f.source] },
            {
                context: {
                    runId: f.runId,
                    executionContextId: randomUUID(),
                    contextSnapshotId: randomUUID(),
                },
                recursionLimit: 50,
            },
        ),
        (error) => error.name === "GraphRecursionError",
    );
});
