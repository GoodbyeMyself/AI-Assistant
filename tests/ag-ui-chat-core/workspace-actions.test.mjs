/** 用显式 Mock 端口与可控 Promise 验证共享工作区的异步操作，不依赖真实账号或模型。 */
import assert from "node:assert/strict";
import test from "node:test";
import { AssistantApiError } from "../../packages/assistant-transport/dist/index.js";
import { createChatRunActions } from "../../packages/assistant-ui/dist/chat/execution/run-actions.js";
import {
    refreshSessionPage,
    loadMoreSessionPages,
} from "../../packages/assistant-ui/dist/chat/sessions/session-pages.js";
import { toMessages } from "../../packages/assistant-ui/dist/chat/state/workspace-history.js";

/** 控制返回时机，验证切换会话、重置和重复点击期间的真实异步分支。 */
function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => {
        resolve = yes;
        reject = no;
    });
    return { promise, resolve, reject };
}

/** 推进已排队的微任务，等待 submit 启动的后台 SSE 消费，不使用时间延迟。 */
const flush = () => new Promise(setImmediate);
const approval = { id: "interrupt", runId: "old-run", reason: "write", status: "pending" };
const event = { type: "RUN_FINISHED", threadId: "session", runId: "run" };

/** 每次创建独立 refs、状态和端口记录，模拟 Shell 按当前渲染创建动作。 */
function runFixture(overrides = {}, transportOverrides = {}) {
    const actions = [],
        errors = [],
        calls = [];
    const transport = {
        createContextSnapshot: async (context, mode) => {
            calls.push(["context", context, mode]);
            return { id: "snapshot" };
        },
        createRun: async (id, input) => {
            calls.push(["create", id, input]);
            return { runId: "run" };
        },
        resumeRun: async (id, input) => {
            calls.push(["resume", id, input]);
            return { runId: "resumed" };
        },
        async *watchRun(id) {
            calls.push(["watch", id]);
            yield event;
        },
        getRun: async (id) => {
            calls.push(["get", id]);
            return { status: "completed" };
        },
        cancelRun: async (id) => {
            calls.push(["cancel", id]);
        },
        ...transportOverrides,
    };
    const options = {
        transport,
        mode: "assistant",
        selectedObject: undefined,
        getContext: undefined,
        activeSessionId: "session",
        activeSessionRef: { current: "session" },
        resolvingInterrupts: { current: new Set() },
        state: { activeRunId: undefined, messages: [], seenEventIds: new Set() },
        modelBusy: false,
        sessionBusy: false,
        createSession: async () => "session",
        refreshSessions: async () => [],
        dispatch: (action) => actions.push(action),
        setError: (error) => errors.push(error),
        ...overrides,
    };
    return { options, actions, errors, calls, ...createChatRunActions(options) };
}

/** 模拟 React 的函数式状态更新，保留对分页状态和请求游标的观察。 */
function pageFixture(listSessionPage) {
    let sessions = [],
        page = { hasMore: false, loading: false };
    const transport = { listSessionPage };
    const options = {
        transport,
        sessionTransportRef: { current: transport },
        sessionPageRequest: {
            current: { generation: 0, loading: false, cursor: undefined, hasMore: false },
        },
        removedSessionIds: { current: new Set() },
        setSessions: (value) => {
            sessions = typeof value === "function" ? value(sessions) : value;
        },
        setSessionPage: (value) => {
            page = typeof value === "function" ? value(page) : value;
        },
    };
    return {
        options,
        get sessions() {
            return sessions;
        },
        get page() {
            return page;
        },
    };
}

/** 生成排序明确的活动会话。 */
const session = (id, day = "09") => ({
    id,
    title: id,
    status: "active",
    mode: "assistant",
    createdAt: `2026-11-${day}T00:00:00Z`,
});

/** 生成不触发工具重放的服务端消息。 */
const message = (id, role, runId) => ({
    id,
    role,
    runId,
    sessionId: "session",
    content: id,
    evidenceRefs: [],
    createdAt: "2026-11-09T00:00:00Z",
});

test("历史恢复将待处理审批挂到最近的对应 Run 助手消息", () => {
    const result = toMessages({
        items: [
            message("first", "assistant", "old-run"),
            message("user", "user", "new-run"),
            message("last", "assistant", "old-run"),
        ],
        pendingInterrupts: [approval],
    });
    assert.deepEqual(result[0].approvals, []);
    assert.equal(result[2].approvals[0].id, approval.id);
    assert.equal(result[2].approvals[0].status, "pending");
    assert.equal(result[2].content, "last");
});

test("历史缺少对应 Run 时补审批占位，无审批则保留消息", () => {
    const result = toMessages({
        items: [message("other", "assistant", "other-run")],
        pendingInterrupts: [approval],
    });
    assert.equal(result.length, 2);
    assert.equal(result[1].id, "approval:interrupt");
    assert.equal(result[1].executionSteps[0].status, "pending");
    assert.deepEqual(toMessages({ items: [] }), []);
});

test("首屏请求 20 项并过滤归档和本地删除，记录下一页游标", async () => {
    const calls = [];
    const f = pageFixture(async (input) => {
        calls.push(input);
        return {
            items: [
                session("keep"),
                session("deleted"),
                { ...session("archive"), status: "archived" },
            ],
            nextCursor: "next",
            hasMore: true,
        };
    });
    f.options.removedSessionIds.current.add("deleted");
    const items = await refreshSessionPage(f.options, true);
    assert.deepEqual(calls, [{ limit: 20 }]);
    assert.deepEqual(
        items.map((x) => x.id),
        ["keep"],
    );
    assert.deepEqual(
        f.sessions.map((x) => x.id),
        ["keep"],
    );
    assert.equal(f.options.sessionPageRequest.current.cursor, "next");
    assert.deepEqual(f.page, { hasMore: true, loading: false });
});

test("刷新请求代际失效后旧结果不能覆盖新首屏", async () => {
    const old = deferred();
    let count = 0;
    const f = pageFixture(() =>
        ++count === 1 ? old.promise : Promise.resolve({ items: [session("new")], hasMore: false }),
    );
    const first = refreshSessionPage(f.options, true);
    await refreshSessionPage(f.options, true);
    old.resolve({ items: [session("old")], hasMore: true, nextCursor: "old" });
    assert.deepEqual(await first, []);
    assert.deepEqual(
        f.sessions.map((x) => x.id),
        ["new"],
    );
    assert.equal(f.page.hasMore, false);
});

test("追加分页请求 10 项，重复触底只发一次且不带回本地删除", async () => {
    const pending = deferred(),
        calls = [];
    const f = pageFixture((input) => {
        calls.push(input);
        return pending.promise;
    });
    f.options.setSessions([session("current")]);
    Object.assign(f.options.sessionPageRequest.current, { hasMore: true, cursor: "before" });
    const first = loadMoreSessionPages(f.options);
    await loadMoreSessionPages(f.options);
    f.options.removedSessionIds.current.add("deleted");
    pending.resolve({ items: [session("older", "08"), session("deleted")], hasMore: false });
    await first;
    assert.deepEqual(calls, [{ limit: 10, before: "before" }]);
    assert.deepEqual(
        f.sessions.map((x) => x.id),
        ["current", "older"],
    );
    assert.equal(f.options.sessionPageRequest.current.loading, false);
});

test("游标未前进时保留可重试错误，重试成功清除错误", async () => {
    let attempts = 0;
    const f = pageFixture(async () =>
        ++attempts === 1
            ? { items: [session("bad")], hasMore: true, nextCursor: "same" }
            : { items: [session("good")], hasMore: false },
    );
    Object.assign(f.options.sessionPageRequest.current, { hasMore: true, cursor: "same" });
    await loadMoreSessionPages(f.options);
    assert.equal(f.sessions.length, 0);
    assert.ok(f.page.error);
    assert.equal(f.options.sessionPageRequest.current.loading, false);
    await loadMoreSessionPages(f.options);
    assert.equal(f.page.error, undefined);
    assert.equal(f.sessions[0].id, "good");
});

test("已失效追加请求的失败不污染新代际的加载状态", async () => {
    const pending = deferred();
    const f = pageFixture(() => pending.promise);
    Object.assign(f.options.sessionPageRequest.current, { hasMore: true, cursor: "before" });
    const first = loadMoreSessionPages(f.options);
    f.options.sessionPageRequest.current.generation++;
    f.options.setSessionPage({ hasMore: false, loading: false });
    pending.reject(new Error("old connection failed"));
    await first;
    assert.deepEqual(f.page, { hasMore: false, loading: false });
    f.options.sessionTransportRef.current = {};
    assert.deepEqual(await refreshSessionPage(f.options), []);
    await loadMoreSessionPages(f.options);
});

test("执行忙碌或无法创建会话时不发 Run", async () => {
    for (const overrides of [
        { modelBusy: true },
        { sessionBusy: true },
        { activeSessionId: undefined, createSession: async () => undefined },
    ]) {
        const f = runFixture(overrides);
        assert.equal(await f.submit("question"), false);
        assert.equal(f.calls.length, 0);
        assert.equal(f.actions.length, 0);
    }
});

test("提交先固化宿主 Context 再关联附件，标题刷新失败不改变已接受 Run", async () => {
    const context = { page: { title: "current" } };
    const f = runFixture({
        getContext: async () => context,
        selectedObject: { id: "ignored", type: "asset", name: "ignored" },
        refreshSessions: async () => {
            throw new Error("refresh failed");
        },
    });
    assert.equal(await f.submit("question", [{ id: "file" }]), true);
    await flush();
    assert.deepEqual(f.calls[0], ["context", context, "assistant"]);
    assert.equal(f.calls[1][0], "create");
    assert.deepEqual(f.calls[1][2].attachmentIds, ["file"]);
    assert.equal(f.calls[1][2].contextSnapshotId, "snapshot");
    assert.equal(f.actions[0].user.attachments[0].id, "file");
    assert.equal(f.actions[1].type, "run-bound");
    assert.equal(
        f.actions.some((x) => x.type === "failed"),
        false,
    );
});

test("没有宿主回调时只投影所选对象，SSE 结束后读取失败或取消终态", async () => {
    for (const status of ["failed", "cancelled"]) {
        const f = runFixture(
            { selectedObject: { id: "asset-1", type: "asset", name: "设备" } },
            { getRun: async () => ({ status }) },
        );
        assert.equal(await f.submit("question"), true);
        await flush();
        assert.deepEqual(f.calls[0][1], {
            object: { type: "asset", rawId: "asset-1", name: "设备" },
        });
        assert.equal(f.actions.at(-1).type, status === "failed" ? "failed" : "cancelled");
    }
});

test("切换会话后旧 Run 事件和失败终态不写入当前消息", async () => {
    const gate = deferred();
    const f = runFixture(
        {},
        {
            async *watchRun() {
                await gate.promise;
                yield event;
            },
            getRun: async () => ({ status: "failed" }),
        },
    );
    await f.submit("question");
    f.options.activeSessionRef.current = "another-session";
    gate.resolve();
    await flush();
    assert.deepEqual(
        f.actions.map((x) => x.type),
        ["submit", "run-bound"],
    );
});

test("提交拒绝保留受控错误，后台断流只提示当前会话", async () => {
    const denied = runFixture(
        {},
        {
            createRun: async () => {
                throw new AssistantApiError(403, "DENIED", "业务拒绝");
            },
        },
    );
    assert.equal(await denied.submit("question"), false);
    assert.equal(denied.actions.at(-1).message, "业务拒绝");
    const dropped = runFixture(
        {},
        {
            async *watchRun() {
                yield await Promise.reject(new Error("private network details"));
            },
        },
    );
    assert.equal(await dropped.submit("question"), true);
    await flush();
    assert.equal(dropped.actions.at(-1).type, "failed");
    assert.equal(dropped.actions.at(-1).message, "连接中断，请刷新会话查看执行状态。");
});

test("同一审批并发提交仅续跑一次，完成后释放锁并绑定新 Run", async () => {
    const gate = deferred();
    let count = 0;
    const f = runFixture(
        {},
        {
            resumeRun: async () => {
                count++;
                return gate.promise;
            },
        },
    );
    const first = f.resolveApproval(approval, "approved");
    await f.resolveApproval(approval, "approved");
    assert.equal(count, 1);
    gate.resolve({ runId: "resumed" });
    await first;
    assert.equal(f.actions.find((x) => x.type === "resume-bound").runId, "resumed");
    assert.equal(f.options.resolvingInterrupts.current.size, 0);
});

test("审批拒绝与表单提交继续使用各自的 Resume 请求", async () => {
    const rejected = runFixture();
    await rejected.resolveApproval(approval, "rejected");
    assert.deepEqual(rejected.calls[0][2].payload, { approved: false });
    assert.equal(rejected.calls[0][2].status, "cancelled");
    const form = { action: "submit", values: { field: "value" } };
    const approved = runFixture();
    await approved.resolveApproval(approval, "approved", form);
    assert.deepEqual(approved.calls[0][2].payload, { form });
    assert.equal(approved.calls[0][2].status, "resolved");
});

test("续跑接受前失败回到待审批，接受后断流不回滚审批", async () => {
    const before = runFixture(
        {},
        {
            resumeRun: async () => {
                throw new AssistantApiError(400, "SENSITIVE_INPUT_BLOCKED", "敏感输入已拦截");
            },
        },
    );
    await before.resolveApproval(approval, "approved");
    assert.deepEqual(
        before.actions.map((x) => x.status),
        ["submitting", "pending"],
    );
    assert.equal(before.errors.at(-1), "敏感输入已拦截");
    assert.equal(before.options.resolvingInterrupts.current.size, 0);
    const after = runFixture(
        {},
        {
            async *watchRun() {
                yield await Promise.reject(new Error("dropped"));
            },
        },
    );
    await after.resolveApproval(approval, "approved");
    assert.equal(after.actions.at(-1).type, "failed");
    assert.equal(
        after.actions.some((x) => x.status === "pending"),
        false,
    );
    assert.equal(after.options.resolvingInterrupts.current.size, 0);
});

test("取消只请求当前渲染绑定的 Run，无活动 Run 时不发请求", () => {
    const empty = runFixture();
    empty.cancel();
    assert.equal(empty.calls.length, 0);
    const active = runFixture({
        state: { activeRunId: "active", messages: [], seenEventIds: new Set() },
    });
    active.cancel();
    assert.deepEqual(active.calls, [["cancel", "active"]]);
});
