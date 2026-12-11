/** 轨迹纯投影与正文队列回归；只注入 tests 内的数据和读取替身，不访问业务系统。 */
import assert from "node:assert/strict";
import test from "node:test";
import {
    filterTrajectory,
    generation,
    historicalSchema,
    projectTrajectory,
    reasoning,
    sourceModel,
    timelineBars,
    trajectoryWindow,
    detailTabs,
    assistantBlocks,
    assistantUsage,
} from "../../apps/assistant-web/src/pages/run-traces/trajectory-model.ts";
import { TraceContentLoader } from "../../apps/assistant-web/src/pages/run-traces/trajectory-content.ts";

const at = (ms) => new Date(Date.UTC(2026, 10, 7) + ms).toISOString();
const span = (id, kind, sequence, extra = {}) => ({
    id,
    runId: "run",
    name: kind === "tool" ? "mcp_a_query" : kind,
    kind,
    sequence,
    startedAt: at(sequence * 100),
    finishedAt: at(sequence * 100 + 50),
    status: "completed",
    input: { state: "captured" },
    output: { state: "captured" },
    ...extra,
});
const detail = (spans) => ({
    run: { id: "run", status: "completed", createdAt: at(0) },
    spans,
    canReadContent: true,
});
const fixture = () => {
    const model = span("model", "model", 3);
    const tool = span("tool", "tool", 4, { toolCallId: "call-1", toolName: "query" });
    const events = [
        span("user", "input", 1, { name: "user", inputRole: "user" }),
        span("context", "input", 2, { name: "server-background", inputRole: "context" }),
    ];
    const schema = {
        type: "function",
        function: { name: "mcp_a_query", parameters: { type: "object" } },
    };
    const bodies = {
        user: { input: { content: "Question", source: { kind: "user" } } },
        context: { input: { content: "Context", source: { kind: "page-context" } } },
        model: {
            input: {
                messages: [
                    [
                        { role: "system", content: "System" },
                        { role: "human", content: "Question" },
                        { role: "system", content: "Context", source: { kind: "page-context" } },
                    ],
                ],
                parameters: { tools: [schema] },
            },
            output: {
                generations: [
                    [
                        {
                            content: "Answer",
                            reasoning: "Provider reasoning",
                            toolCalls: [{ id: "call-1", name: "mcp_a_query", args: { limit: 3 } }],
                        },
                    ],
                ],
            },
        },
        tool: { input: { limit: 3 }, output: { items: [] } },
    };
    return { model, tool, schema, bodies, events };
};

test("user preview consumes a recorded input event and never parses text delimiters or replays history", () => {
    const model = span("model", "model", 4);
    const userText = "你是谁\n【用户】\n这是原话的一部分\n【服务端背景】也是原话";
    const events = [
        span("user", "input", 1, { name: "user", inputRole: "user" }),
        span("background", "input", 2, { name: "server-background", inputRole: "context" }),
        span("attachment", "input", 3, { name: "attachments", inputRole: "context" }),
    ];
    const bodies = {
        user: { input: { content: userText, source: { kind: "user" } } },
        background: { input: { content: "平台生成的时间和页面背景" } },
        attachment: { input: { content: "平台附件片段" } },
        model: {
            input: {
                messages: [
                    [
                        { role: "system", content: "System" },
                        { role: "human", content: "旧用户原话" },
                        { role: "ai", content: "旧回复" },
                        { role: "tool", content: "旧工具结果" },
                        { role: "human", content: "背景+本次原话+附件" },
                    ],
                ],
            },
        },
    };
    const rows = projectTrajectory(detail([...events, model]), bodies);
    const userRow = rows.find((row) => row.kind === "user");
    assert.equal(userRow.preview, userText);
    assert.equal(userRow.raw, userText);
    assert.deepEqual(
        rows.filter((row) => row.kind === "context").map((row) => row.preview),
        ["平台生成的时间和页面背景", "平台附件片段"],
    );
    assert.equal(rows.filter((row) => row.kind === "user").length, 1);
    assert.equal(rows.filter((row) => row.kind === "tool").length, 0);
    assert.ok(!rows.some((row) => row.preview.includes("旧回复")));
});

test("snapshot roles, assistant and paired tool result share stable records", () => {
    const { model, tool, bodies, events } = fixture();
    const rows = projectTrajectory(detail([...events, tool, model]), bodies);
    assert.deepEqual(
        rows.map((row) => row.kind),
        ["system", "user", "context", "assistant", "tool"],
    );
    assert.equal(rows[2].source.kind, "page-context");
    assert.equal(rows[4].step, 1);
    assert.equal(rows[4].sourceModelId, "model");
    assert.match(rows[4].preview, /limit/);
    assert.match(rows[4].result, /items/);
    const additional = projectTrajectory(
        detail([...events, tool, model, span("next", "model", 5)]),
        bodies,
    );
    assert.equal(additional.find((row) => row.spanId === "tool").id, rows[4].id);
});

test("callId beats chronology and historical Schema never comes from a live server", () => {
    const { model, tool, bodies, schema } = fixture();
    const second = span("second", "model", 4);
    const delayedTool = { ...tool, sequence: 5, startedAt: at(500) };
    assert.equal(sourceModel(delayedTool, [model, second, delayedTool], bodies).id, model.id);
    assert.deepEqual(historicalSchema(delayedTool, [model, second], bodies), schema);
    assert.deepEqual(
        historicalSchema({ ...delayedTool, name: "wrapper" }, [model, second], bodies),
        schema,
    );
    assert.equal(historicalSchema(delayedTool, [model, second], {}), undefined);
});

test("sequence disambiguates equal timestamps and parent cycles stay bounded", () => {
    const one = span("z", "model", 1, { startedAt: at(0), parentId: "t" });
    const two = span("t", "tool", 2, { startedAt: at(0), parentId: "z" });
    const rows = projectTrajectory(detail([two, one]), {});
    assert.equal(rows[0].spanId, "z");
    assert.ok(rows.every((row) => row.depth <= 32));
    assert.equal(sourceModel(two, [two, one], {}).id, "z");
});

test("timeline geometry preserves input/model/tool lanes and missing timing stays finite", () => {
    const { model, tool, bodies, events } = fixture();
    const rows = projectTrajectory(detail([...events, model, tool]), bodies);
    const equal = timelineBars(rows, false);
    assert.deepEqual(
        equal.map((bar) => bar.lane),
        [0, 0, 0, 1, 2],
    );
    assert.ok(equal.every((bar) => bar.width === 20));
    const actual = timelineBars(
        [...rows, { ...rows[0], id: "untimed", startedAt: undefined }],
        true,
    );
    assert.ok(actual.every((bar) => Number.isFinite(bar.left) && Number.isFinite(bar.width)));
    assert.deepEqual(timelineBars([], true), []);
});

test("search only loaded text, folds keep inputs and no model step is promoted into a user turn", () => {
    const { model, tool, bodies, events } = fixture();
    const rows = projectTrajectory(detail([...events, model, tool]), bodies);
    assert.deepEqual(
        filterTrajectory(rows, "Question", true, true, true).map((row) => row.kind),
        ["user"],
    );
    assert.equal(filterTrajectory(rows, "", true, true, false).length, 3);
    assert.equal(
        filterTrajectory(rows, "", false, false, true).filter(
            (row) => !row.snapshot && row.kind === "tool",
        ).length,
        0,
    );
    assert.equal(generation({}).content, undefined);
    assert.equal(reasoning(bodies.model.output), "Provider reasoning");
});

test("virtual window stays bounded and includes a far selected range", () => {
    const result = trajectoryWindow(100000, 600000, 600);
    assert.ok(result.end - result.start <= 44);
    assert.equal(result.before + (result.end - result.start) * 30 + result.after, 3000000);
    assert.deepEqual(trajectoryWindow(0, 0, 0), { start: 0, end: 0, before: 0, after: 0 });
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("content loader deduplicates and caps in-flight reads at four", async () => {
    const requests = [];
    const loader = new TraceContentLoader(
        (id) => new Promise((resolve) => requests.push({ id, resolve })),
        () => {},
    );
    loader.start();
    const spans = Array.from({ length: 7 }, (_, index) => span("s" + index, "model", index));
    const promises = spans.map((item) => loader.read(item, "input"));
    assert.equal(loader.read(spans[0], "input"), promises[0]);
    await tick();
    assert.equal(requests.length, 4);
    requests[0].resolve({ value: "first" });
    await tick();
    assert.equal(requests.length, 5);
    loader.dispose();
    for (const request of requests.slice(1)) request.resolve({ value: "discarded" });
    await Promise.all(promises);
    assert.deepEqual(loader.bodies, {});
    assert.equal(requests.length, 5);
});

test("closed viewers cannot publish stale content, and failures do not expose error payloads", async () => {
    let finish;
    let changes = 0;
    const loader = new TraceContentLoader(
        () =>
            new Promise((resolve) => {
                finish = resolve;
            }),
        () => changes++,
    );
    loader.start();
    const pending = loader.read(span("s", "model", 1), "input");
    await tick();
    loader.dispose();
    const before = changes;
    finish({ value: "private response" });
    await pending;
    assert.equal(changes, before);
    assert.deepEqual(loader.bodies, {});

    const failed = new TraceContentLoader(
        () => Promise.reject(new Error("sensitive-error-body")),
        () => {},
    );
    failed.start();
    await failed.read(span("s", "tool", 1), "input");
    assert.ok(!JSON.stringify(failed.errors).includes("sensitive-error-body"));
    failed.dispose();
});

test("non-captured payloads never start a read", async () => {
    let requests = 0;
    const loader = new TraceContentLoader(
        async () => {
            requests++;
            return { value: "no" };
        },
        () => {},
    );
    loader.start();
    for (const state of ["disabled", "expired", "blocked", "oversized"])
        await loader.read(span(state, "model", 1, { input: { state } }), "input");
    assert.equal(requests, 0);
    loader.dispose();
});

test("system records have fixed labels, historical catalogs, update diffs and dedicated tabs", () => {
    const first = span("m1", "model", 1),
        next = span("m2", "model", 2);
    const firstTool = {
        type: "function",
        function: { name: "old", description: "Old", parameters: {} },
    };
    const nextTool = {
        type: "function",
        function: { name: "new", description: "New", parameters: {} },
    };
    const bodies = {
        m1: {
            input: {
                messages: [[{ role: "system", content: "Long system ".repeat(50) }]],
                parameters: { tools: [firstTool] },
            },
        },
        m2: {
            input: {
                messages: [[{ role: "system", content: "Long system ".repeat(50) }]],
                parameters: { tools: [nextTool] },
            },
        },
    };
    const rows = projectTrajectory(detail([first, next]), bodies);
    const systems = rows.filter((row) => row.kind === "system");
    assert.equal(systems[0].preview, "初始系统提示词");
    assert.deepEqual(detailTabs(systems[0], true), ["系统提示词", "工具"]);
    assert.deepEqual(systems[0].prompt.tools, [firstTool]);
    assert.equal(systems[1].title, "工具已更新");
    assert.deepEqual(detailTabs(systems[1], true), ["差异", "系统提示词", "工具"]);
    assert.deepEqual(systems[1].previousPrompt.tools, [firstTool]);
    assert.deepEqual(systems[1].prompt.tools, [nextTool]);
    assert.deepEqual(
        detailTabs(
            { ...systems[0], prompt: { system: "Only", tools: [], catalogRecorded: false } },
            true,
        ),
        ["系统提示词"],
    );
    assert.deepEqual(detailTabs(systems[0], false), ["概述"]);
});

test("inspector tabs keep messages separate from requests and tools", () => {
    const { model, tool, events, bodies } = fixture();
    const rows = projectTrajectory(detail([...events, model, tool]), bodies);
    const assistant = rows.find((row) => row.kind === "assistant");
    assert.deepEqual(detailTabs(assistant, true), ["概述", "预览", "原始内容"]);
    assert.deepEqual(detailTabs({ ...assistant, kind: "request" }, true), [
        "概述",
        "选项",
        "用量",
        "计时",
    ]);
    assert.deepEqual(
        detailTabs(
            rows.find((row) => row.kind === "user"),
            true,
        ),
        ["概述", "预览", "原始内容", "来源"],
    );
    const toolRow = rows.find((row) => row.kind === "tool");
    assert.deepEqual(detailTabs(toolRow, true, bodies.tool), [
        "概述",
        "参数",
        "结果",
        "Schema",
        "计时",
    ]);
    assert.deepEqual(detailTabs(toolRow, true, {}), ["概述", "Schema", "计时"]);
    const blocks = assistantBlocks(bodies.model.output);
    assert.deepEqual(
        blocks.map((block) => block.type),
        ["thinking", "text", "tool-call"],
    );
    assert.equal(blocks[2].callId, "call-1");
});

test("tool-call order wins over parallel completion and ordinary chains are not subtools", () => {
    const model = span("m", "model", 1);
    const a = span("a", "tool", 2, { toolCallId: "A", parentId: "m", finishedAt: at(900) });
    const b = span("b", "tool", 3, { toolCallId: "B", parentId: "m", finishedAt: at(600) });
    const chain = span("internal", "chain", 4, { parentId: "b" });
    const child = span("child", "tool", 5, { parentId: "internal" });
    const bodies = {
        m: {
            output: {
                generations: [
                    [
                        {
                            content: "Calling",
                            toolCalls: [
                                { id: "B", name: "second", args: {} },
                                { id: "A", name: "first", args: {} },
                            ],
                        },
                    ],
                ],
            },
        },
    };
    const rows = projectTrajectory(detail([a, chain, child, b, model]), bodies);
    assert.deepEqual(
        rows
            .filter((row) => row.kind === "tool" || row.kind === "subtool")
            .map((row) => row.spanId),
        ["b", "child", "a"],
    );
    assert.equal(rows.find((row) => row.spanId === "child").kind, "subtool");
    assert.ok(!rows.some((row) => row.spanId === "internal"));
    assert.equal(rows.filter((row) => row.spanId === "b").length, 1);
    assert.equal(
        filterTrajectory(rows, "", false, true, true).filter(
            (row) => row.kind === "tool" || row.kind === "subtool",
        ).length,
        0,
    );
    const unlinked = span("unlinked", "tool", 9);
    assert.equal(sourceModel(unlinked, [model, unlinked], bodies), undefined);
});

test("assistant token facts count output only while request totals remain independent", () => {
    assert.deepEqual(
        assistantUsage({ inputTokens: 120, outputTokens: 5, totalTokens: 125, reasoningTokens: 2 }),
        { output: 5, reasoning: 2, content: 3 },
    );
    assert.deepEqual(assistantUsage({ inputTokens: 120, outputTokens: 5, totalTokens: 125 }), {
        output: 5,
    });
    assert.deepEqual(assistantUsage(undefined), {});
});
