/** 用显式 Mock 端口和静态渲染验证会话管理与无状态展示，无真实账号或业务写入。 */
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { createSessionActions } from "../../packages/assistant-ui/dist/chat/sessions/session-actions.js";
import {
    createSessionMenu,
    SessionListFooter,
} from "../../packages/assistant-ui/dist/chat/sessions/session-navigation.js";
import { SessionArchiveContent } from "../../packages/assistant-ui/dist/chat/sessions/SessionArchiveDrawer.js";

const require = createRequire(new URL("../../packages/assistant-ui/package.json", import.meta.url));
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

/** 创建排序明确的活动会话摘要。 */
const session = (id, status = "active") => ({
    id,
    title: id,
    status,
    mode: "assistant",
    createdAt: "2026-11-09T00:00:00Z",
});

/** 模拟 React setter，操作动作只使用注入的 transport 和 refs。 */
function fixture(overrides = {}, port = {}) {
    let sessions = [session("current"), session("next")],
        archived = [],
        active = "current";
    const calls = [],
        actions = [],
        errors = [],
        busy = [],
        restoreErrors = [],
        loading = [];
    const transport = {
        updateSession: async (id, input) => {
            calls.push(["update", id, input]);
            return {
                ...session(id, input.archived ? "archived" : "active"),
                ...(input.title ? { title: input.title } : {}),
            };
        },
        deleteSession: async (id) => {
            calls.push(["delete", id]);
        },
        ...port,
    };
    const options = {
        transport,
        sessions,
        activeSessionId: active,
        activeSessionRef: { current: active },
        sessionTransportRef: { current: transport },
        removedSessionIds: { current: new Set() },
        sessionBusy: false,
        archiveBusy: false,
        archiveOpen: false,
        archiveLoading: false,
        setSessions: (value) => {
            sessions = typeof value === "function" ? value(sessions) : value;
        },
        setArchivedSessions: (value) => {
            archived = typeof value === "function" ? value(archived) : value;
        },
        setActiveSessionId: (id) => {
            active = id;
        },
        setArchiveBusy: (value) => busy.push(value),
        setRestoreError: (value) => restoreErrors.push(value),
        setLoading: (value) => loading.push(value),
        setError: (error) => errors.push(error),
        dispatch: (action) => actions.push(action),
        ...overrides,
    };
    return {
        options,
        calls,
        actions,
        errors,
        busy,
        restoreErrors,
        loading,
        get sessions() {
            return sessions;
        },
        get archived() {
            return archived;
        },
        get active() {
            return active;
        },
        ...createSessionActions(options),
    };
}

test("重命名只替换对应列表项，服务端失败保留旧标题", async () => {
    const f = fixture();
    await f.renameSession("next", "新标题");
    assert.equal(f.sessions[0].title, "current");
    assert.equal(f.sessions[1].title, "新标题");
    assert.deepEqual(f.calls, [["update", "next", { title: "新标题" }]]);
    const failed = fixture(
        {},
        {
            updateSession: async () => {
                throw new Error("denied");
            },
        },
    );
    await assert.rejects(failed.renameSession("current", "new"));
    assert.equal(failed.sessions[0].title, "current");
});

test("删除当前会话后过滤分页回流并切到剩余首条，删除其他会话保留当前消息", async () => {
    const current = fixture();
    await current.deleteSession("current");
    assert.deepEqual(
        current.sessions.map((item) => item.id),
        ["next"],
    );
    assert.equal(current.active, "next");
    assert.deepEqual(current.actions, [{ type: "reset", messages: [] }]);
    assert.ok(current.options.removedSessionIds.current.has("current"));
    const other = fixture();
    await other.deleteSession("next");
    assert.equal(other.active, "current");
    assert.deepEqual(other.actions, []);
});

test("执行中不删除，服务端删除失败不移动本地条目", async () => {
    const busy = fixture({ sessionBusy: true });
    await assert.rejects(busy.deleteSession("current"));
    assert.deepEqual(busy.calls, []);
    const failed = fixture(
        {},
        {
            deleteSession: async () => {
                throw new Error("denied");
            },
        },
    );
    await assert.rejects(failed.deleteSession("current"));
    assert.equal(failed.sessions.length, 2);
    assert.equal(failed.options.removedSessionIds.current.size, 0);
});

test("归档当前会话保存后移动列表并清空消息，最后一条归档结束加载", async () => {
    const f = fixture();
    await f.changeSessionArchive("current", true);
    assert.equal(f.active, "next");
    assert.deepEqual(
        f.sessions.map((x) => x.id),
        ["next"],
    );
    assert.equal(f.archived[0].status, "archived");
    assert.ok(f.options.removedSessionIds.current.has("current"));
    assert.deepEqual(f.busy, [true, false]);
    const last = fixture({ sessions: [session("current")] });
    await last.changeSessionArchive("current", true);
    assert.equal(last.active, undefined);
    assert.deepEqual(last.loading, [false]);
});

test("恢复会话撤销过滤并合并最近列表，不改变活动会话和消息", async () => {
    const f = fixture();
    f.options.removedSessionIds.current.add("restored");
    f.options.setArchivedSessions([session("restored", "archived")]);
    await f.changeSessionArchive("restored", false);
    assert.equal(f.options.removedSessionIds.current.has("restored"), false);
    assert.equal(f.archived.length, 0);
    assert.equal(f.sessions.find((x) => x.id === "restored").status, "active");
    assert.equal(f.active, "current");
    assert.deepEqual(f.actions, []);
});

test("执行、归档忙碌或抽屉加载时不发送归档请求", async () => {
    for (const overrides of [
        { sessionBusy: true },
        { archiveBusy: true },
        { archiveOpen: true, archiveLoading: true },
    ]) {
        const f = fixture(overrides);
        await f.changeSessionArchive("current", true);
        assert.deepEqual(f.calls, []);
        assert.deepEqual(f.busy, []);
    }
});

test("切换 transport 后归档响应不写入旧列表，仍释放忙碌状态", async () => {
    let resolve;
    const pending = new Promise((done) => {
        resolve = done;
    });
    const f = fixture({}, { updateSession: () => pending });
    const action = f.changeSessionArchive("current", true);
    f.options.sessionTransportRef.current = {};
    resolve(session("current", "archived"));
    await action;
    assert.equal(f.sessions.length, 2);
    assert.deepEqual(f.archived, []);
    assert.deepEqual(f.actions, []);
    assert.deepEqual(f.busy, [true, false]);
});

test("归档与恢复失败展示不同反馈且不移动条目", async () => {
    for (const archived of [true, false]) {
        const f = fixture(
            {},
            {
                updateSession: async () => {
                    throw new Error("denied");
                },
            },
        );
        await f.changeSessionArchive("current", archived);
        assert.equal(f.sessions.length, 2);
        assert.deepEqual(f.busy, [true, false]);
        if (archived) assert.equal(f.errors.at(-1), "归档失败，请重试。");
        else assert.equal(f.restoreErrors.at(-1), true);
    }
});

/** 创建菜单操作记录器，不依赖 Ant Design 的浏览器事件实现。 */
function menuFixture(overrides = {}) {
    const events = [];
    const menu = createSessionMenu({
        sessions: [session("current")],
        sessionBusy: false,
        archiveBusy: false,
        archiveOpen: false,
        archiveLoading: false,
        changeSessionArchive: async (...args) => events.push(["archive", ...args]),
        setSessionListOpen: (open) => events.push(["open", open]),
        setSessionAction: (action) => events.push(["action", action]),
        ...overrides,
    });
    return { menu, events };
}

test("菜单重命名/删除先关闭列表再开对话框，归档使用独立动作", () => {
    for (const type of ["rename", "delete"]) {
        const f = menuFixture();
        f.menu({ key: "current" }).onClick({ key: type });
        assert.deepEqual(f.events, [
            ["open", false],
            ["action", { type, session: session("current") }],
        ]);
    }
    const f = menuFixture();
    f.menu({ key: "current" }).onClick({ key: "archive" });
    assert.deepEqual(f.events, [["archive", "current", true]]);
});

test("菜单忽略未知操作、缺失会话与归档忙碌，加载时归档禁用", () => {
    const f = menuFixture();
    f.menu({ key: "current" }).onClick({ key: "unknown" });
    f.menu({ key: "missing" }).onClick({ key: "delete" });
    assert.deepEqual(f.events, []);
    const busy = menuFixture({ archiveBusy: true });
    busy.menu({ key: "current" }).onClick({ key: "rename" });
    assert.deepEqual(busy.events, []);
    const loading = menuFixture({ archiveOpen: true, archiveLoading: true });
    assert.equal(
        loading.menu({ key: "current" }).items.find((x) => x.key === "archive").disabled,
        true,
    );
});

/** 静态渲染归档内容，验证文案与禁用语义；不声称验证浏览器浮层。 */
function archiveHtml(overrides = {}) {
    return renderToStaticMarkup(
        createElement(SessionArchiveContent, {
            archivedSessions: [],
            archiveLoading: false,
            archiveError: false,
            restoreError: false,
            sessionBusy: false,
            archiveBusy: false,
            changeSessionArchive: async () => {},
            ...overrides,
        }),
    );
}

test("归档内容区分加载、错误和空态，列表中转义标题并保留恢复操作", () => {
    assert.match(archiveHtml({ archiveLoading: true }), /正在加载归档/);
    assert.match(archiveHtml({ archiveError: true }), /归档加载失败/);
    assert.match(archiveHtml(), /暂无已归档会话/);
    // 恢复失败通知由 OperationFeedback 的客户端 Effect 发布，静态渲染不验证通知浮层。
    const html = archiveHtml({
        archivedSessions: [{ ...session("one", "archived"), title: "<设备>" }],
    });
    assert.match(html, /&lt;设备&gt;/);
    assert.match(html, /恢复会话：/);
    assert.match(
        archiveHtml({ archivedSessions: [session("one", "archived")], archiveBusy: true }),
        /disabled/,
    );
});

test("分页页脚区分未加载、加载、重试和完成状态", () => {
    const html = (sessions, sessionPage) =>
        renderToStaticMarkup(
            createElement(SessionListFooter, {
                sessions,
                sessionPage,
                loadMoreSessions: async () => {},
            }),
        );
    assert.equal(html([], { hasMore: false, loading: false }), "");
    assert.match(html([session("one")], { hasMore: true, loading: true }), /正在加载会话/);
    assert.match(html([], { hasMore: true, loading: false, error: "点击重试" }), /点击重试/);
    assert.match(html([session("one")], { hasMore: false, loading: false }), /已显示全部会话/);
});
