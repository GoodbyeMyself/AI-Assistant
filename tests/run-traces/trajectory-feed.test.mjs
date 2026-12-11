/** 轨迹作用域与会话聚合回归：测试替身只提供元数据，不访问真实业务或模型。 */
import assert from "node:assert/strict";
import test from "node:test";
import {
    TrajectoryFeed,
    trajectoryFailureMessage,
} from "../../apps/assistant-web/src/pages/run-traces/trajectory-feed.ts";
import { TraceContentLoader } from "../../apps/assistant-web/src/pages/run-traces/trajectory-content.ts";
import { projectSessionTrajectory } from "../../apps/assistant-web/src/pages/run-traces/trajectory-model.ts";

const at = (value) => new Date(Date.UTC(2026, 10, 7) + value * 1000).toISOString();

test("trace failure copy distinguishes HTTP states without exposing raw errors", () => {
    const messages = [401, 403, 404, 429, 500].map((status) =>
        trajectoryFailureMessage({ status, message: "private-token-sample" }),
    );
    assert.equal(new Set(messages).size, 5);
    for (const message of messages) assert.doesNotMatch(message, /private-token-sample/);
    assert.match(messages[0], /重新登录/);
    assert.match(messages[1], /无权/);
    assert.match(messages[2], /不存在/);
    assert.match(messages[3], /频繁/);
    assert.equal(trajectoryFailureMessage(null), messages[4]);
    assert.equal(trajectoryFailureMessage(new Error("secret")), messages[4]);
});
const run = (id, index, extra = {}) => ({
    id,
    sessionId: "session",
    sessionTitle: "Test",
    sessionStatus: "active",
    ownerId: "user",
    modelConfigVersion: "model",
    contextSnapshotId: "context",
    createdAt: at(index),
    status: "completed",
    ...extra,
});
const span = (owner, index, extra = {}) => ({
    id: owner.id + ":" + index,
    runId: owner.id,
    name: "model",
    kind: "model",
    sequence: index,
    startedAt: owner.createdAt,
    finishedAt: at(100),
    status: "completed",
    input: { state: "captured", digest: "input" },
    output: { state: "captured", digest: "output" },
    ...extra,
});
const detail = (owner, count = 1, offset = 0) => ({
    run: owner,
    spans: Array.from({ length: count }, (_, index) => span(owner, index + offset)),
    canReadContent: true,
});
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("single execution retains loaded step pages across metadata refresh", async () => {
    const owner = run("one", 1);
    const calls = [];
    const feed = new TrajectoryFeed(
        { kind: "run", id: owner.id },
        {
            listRunTraces: async () => {
                throw new Error("Not a session");
            },
            getRunTrace: async (id, cursor) => {
                calls.push({ id, cursor });
                return cursor
                    ? detail(owner, 50, 100)
                    : { ...detail(owner, 100), nextCursor: "100" };
            },
        },
        () => {},
    );
    feed.start();
    await feed.refresh();
    assert.equal(feed.hasMoreSpans, true);
    await feed.moreSpans();
    assert.equal(feed.details[0].spans.length, 150);
    assert.equal(feed.hasMoreSpans, false);
    await feed.refresh();
    assert.equal(feed.details[0].spans.length, 150);
    assert.equal(new Set(feed.details[0].spans.map((item) => item.id)).size, 150);
    assert.equal(feed.hasMoreSpans, false);
    assert.ok(calls.every((call) => call.id === owner.id));
    feed.dispose();
});

test("session history and new head executions merge without resetting the older cursor", async () => {
    const a = run("a", 1),
        b = run("b", 2),
        c = run("c", 3);
    let newest = b;
    const feed = new TrajectoryFeed(
        { kind: "session", id: "session" },
        {
            listRunTraces: async ({ cursor }) =>
                cursor
                    ? { items: [a] }
                    : { items: newest === b ? [b] : [c, b], nextCursor: "older" },
            getRunTrace: async (id) => detail([a, b, c].find((item) => item.id === id)),
        },
        () => {},
    );
    feed.start();
    await feed.refresh();
    assert.equal(feed.historyComplete, false);
    await feed.refresh(true);
    assert.deepEqual(
        feed.details.map((item) => item.run.id),
        ["a", "b"],
    );
    assert.equal(feed.historyComplete, true);
    newest = c;
    await feed.refresh();
    assert.deepEqual(
        feed.details.map((item) => item.run.id),
        ["a", "b", "c"],
    );
    assert.equal(feed.hasOlderExecutions, false);
    assert.equal(
        feed.details.every((item) => item.spans.every((step) => step.runId === item.run.id)),
        true,
    );
    feed.dispose();
});

test("metadata reads cap concurrency at four and closed scopes discard late responses", async () => {
    const owners = Array.from({ length: 9 }, (_, index) => run("r" + index, index));
    const requests = [];
    let changes = 0;
    const feed = new TrajectoryFeed(
        { kind: "session", id: "session" },
        {
            listRunTraces: async () => ({ items: owners }),
            getRunTrace: (id) => new Promise((resolve) => requests.push({ id, resolve })),
        },
        () => changes++,
    );
    feed.start();
    const pending = feed.refresh();
    await tick();
    assert.equal(requests.length, 4);
    feed.dispose();
    const before = changes;
    for (const request of requests)
        request.resolve(detail(owners.find((owner) => owner.id === request.id)));
    await pending;
    await tick();
    assert.equal(requests.length, 4);
    assert.equal(changes, before);
    assert.deepEqual(feed.details, []);
});

test("StrictMode restart cannot publish old-generation metadata or reset a new busy state", async () => {
    const owner = run("one", 1),
        requests = [];
    const feed = new TrajectoryFeed(
        { kind: "run", id: "one" },
        {
            listRunTraces: async () => ({ items: [] }),
            getRunTrace: () => new Promise((resolve) => requests.push(resolve)),
        },
        () => {},
    );
    feed.start();
    const old = feed.refresh();
    await tick();
    feed.dispose();
    feed.start();
    const next = feed.refresh();
    await tick();
    requests[0](detail({ ...owner, status: "failed" }));
    await old;
    assert.equal(feed.busy, true);
    assert.deepEqual(feed.details, []);
    requests[1](detail(owner));
    await next;
    assert.equal(feed.details[0].run.status, "completed");
    feed.dispose();
});

test("authorization/resource failure removes cached metadata and hides private error payloads", async () => {
    const owner = run("one", 1);
    let fail = false;
    const feed = new TrajectoryFeed(
        { kind: "run", id: owner.id },
        {
            listRunTraces: async () => ({ items: [] }),
            getRunTrace: async () => {
                if (fail) throw new Error("private-error-content");
                return detail(owner);
            },
        },
        () => {},
    );
    feed.start();
    await feed.refresh();
    assert.equal(feed.details.length, 1);
    fail = true;
    await feed.refresh();
    assert.deepEqual(feed.details, []);
    assert.ok(feed.error && !feed.error.includes("private-error-content"));
    feed.dispose();
});

test("a mismatched execution or step owner cannot enter the selected scope", async () => {
    const owner = run("one", 1),
        other = run("other", 2);
    for (const response of [detail(other), { ...detail(owner), spans: [span(other, 0)] }]) {
        const feed = new TrajectoryFeed(
            { kind: "run", id: owner.id },
            {
                listRunTraces: async () => ({ items: [] }),
                getRunTrace: async () => response,
            },
            () => {},
        );
        feed.start();
        await feed.refresh();
        assert.deepEqual(feed.details, []);
        assert.ok(feed.error);
        feed.dispose();
    }
});

test("session projection deduplicates initial systems and groups resume executions without replay", () => {
    const a = run("a", 1),
        resumed = run("resume", 2, { resumedFromRunId: a.id }),
        b = run("b", 3);
    const prompt = {
        messages: [[{ role: "system", content: "System" }]],
        parameters: { tools: [] },
    };
    const bodies = {};
    const traces = [a, resumed, b].map((owner) => {
        const model = span(owner, 2);
        bodies[model.id] = { input: prompt, output: { generations: [[{ content: owner.id }]] } };
        const inputs = owner.resumedFromRunId
            ? []
            : [span(owner, 1, { kind: "input", inputRole: "user", name: "user" })];
        for (const input of inputs)
            bodies[input.id] = { input: { content: "ask " + owner.id, source: { kind: "user" } } };
        return { ...detail(owner), spans: [...inputs, model] };
    });
    const rows = projectSessionTrajectory([...traces].reverse(), bodies, true);
    assert.equal(rows.filter((row) => row.kind === "system").length, 1);
    assert.deepEqual(
        rows.filter((row) => row.kind === "user").map((row) => row.turnLabel),
        ["第 1 轮", "第 2 轮"],
    );
    assert.match(rows.find((row) => row.spanId === "resume:2").executionLabel, /第 1 轮.*恢复执行/);
    assert.equal(rows.filter((row) => row.beginsExecution).length, 3);
    bodies["b:2"] = {
        ...bodies["b:2"],
        input: { ...prompt, parameters: { tools: [{ name: "new", parameters: {} }] } },
    };
    const updated = projectSessionTrajectory(traces, bodies, true).filter(
        (row) => row.kind === "system",
    );
    assert.equal(updated.length, 2);
    assert.ok(updated[1].previousPrompt);
    const partial = projectSessionTrajectory([traces[1]], bodies, false);
    assert.match(partial[0].title, /片段/);
    assert.match(partial.find((row) => row.kind === "assistant").turnLabel, /前序未加载/);
});

test("expired or superseded body metadata evicts cache and rejects an old in-flight response", async () => {
    const owner = run("one", 1),
        value = span(owner, 0),
        requests = [];
    const loader = new TraceContentLoader(
        () => new Promise((resolve) => requests.push(resolve)),
        () => {},
    );
    loader.start();
    loader.reconcile([value]);
    const first = loader.read(value, "input");
    await tick();
    loader.reconcile([{ ...value, input: { state: "expired" } }]);
    requests[0]({ value: "stale" });
    await first;
    assert.deepEqual(loader.bodies, {});
    const fresh = { ...value, input: { state: "captured", digest: "new" } };
    loader.reconcile([fresh]);
    const second = loader.read(fresh, "input");
    await tick();
    requests[1]({ value: "fresh" });
    await second;
    assert.equal(loader.bodies[value.id].input, "fresh");
    loader.reconcile([{ ...fresh, input: { state: "blocked" } }]);
    assert.deepEqual(loader.bodies, {});
    loader.dispose();
});
