/** 验证工作区头部静态展示及输入区装配回调，不访问真实模型或业务系统。 */
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { WorkspaceHeader } from "../../packages/assistant-ui/dist/chat/layout/WorkspaceHeader.js";
import { WorkspaceComposer } from "../../packages/assistant-ui/dist/chat/composer/WorkspaceComposer.js";

const require = createRequire(new URL("../../packages/assistant-ui/package.json", import.meta.url));
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const flush = () => new Promise(setImmediate);

/** 传入稳定的父级状态和纯插槽，静态渲染不验证浮层或焦点。 */
function headerProps(overrides = {}) {
    return {
        panelLayout: false,
        useSessionHeader: false,
        resolvedHeading: "测试助手",
        hasTrajectory: false,
        conversationTabs: createElement("nav", null, "轨迹页签"),
        activeSessionTitle: "当前会话",
        showArchiveDrawer: true,
        archiveBusy: false,
        sidebarHeader: undefined,
        sessionListButton: createElement("span", null, "会话列表插槽"),
        activeSessionMenu: undefined,
        sessionBusy: false,
        sessionAction: undefined,
        createSession: async () => "new",
        setArchiveLoading: () => {},
        setArchiveOpen: () => {},
        ...overrides,
    };
}

/** 遍历无状态组件返回的元素树，调用真实操作回调，避免模拟第三方 DOM 事件。 */
function findElement(root, predicate) {
    if (!root || typeof root !== "object") return undefined;
    if (predicate(root)) return root;
    for (const child of [root.props?.children].flat(Infinity)) {
        const found = findElement(child, predicate);
        if (found) return found;
    }
    return undefined;
}

/** 注入端口与 React setter 的等价记录器；工作区输入区本身不持有 Hook。 */
function composerFixture(overrides = {}, port = {}) {
    const calls = [],
        busy = [],
        errors = [];
    let models = [{ id: "default", name: "默认模型", isDefault: true }];
    let sessions = [{ id: "session", modelId: "selected" }];
    const transport = {
        listModels: async () => {
            calls.push(["models"]);
            return { items: [{ id: "fresh" }] };
        },
        updateSession: async (id, input) => {
            calls.push(["update", id, input]);
            return { id, ...input };
        },
        ...port,
    };
    const props = {
        transport,
        activeSessionId: "session",
        activeRunId: undefined,
        conversationView: "conversation",
        hasPendingApproval: false,
        archiveBusy: false,
        modelBusy: false,
        modelsLoaded: true,
        models,
        sessions,
        sessionAction: undefined,
        loading: false,
        sessionBusy: false,
        attachmentPolicy: undefined,
        composerObjectName: "当前对象",
        setModels: (value) => {
            models = typeof value === "function" ? value(models) : value;
        },
        setSessions: (value) => {
            sessions = typeof value === "function" ? value(sessions) : value;
        },
        setModelBusy: (value) => busy.push(value),
        setError: (error) => errors.push(error),
        submit: async (...args) => {
            calls.push(["submit", ...args]);
            return false;
        },
        cancel: () => calls.push(["cancel"]),
        ...overrides,
    };
    const view = WorkspaceComposer(props);
    const composer = view.props.children.props.children;
    return {
        view,
        composer,
        calls,
        busy,
        errors,
        props,
        get models() {
            return models;
        },
        get sessions() {
            return sessions;
        },
    };
}

test("三种头部保留默认说明、面板品牌及会话标题/轨迹插槽", () => {
    const html = (overrides) =>
        renderToStaticMarkup(createElement(WorkspaceHeader, headerProps(overrides)));
    assert.match(html({}), /TRUSTED BUSINESS AI/);
    assert.match(html({ panelLayout: true }), /assistant-chat-header--panel/);
    assert.match(html({ panelLayout: true }), /会话列表插槽/);
    const session = html({ useSessionHeader: true, activeSessionTitle: "<当前会话>" });
    assert.match(session, /&lt;当前会话&gt;/);
    assert.match(session, /assistant-chat-header--session/);
    const trajectory = html({ useSessionHeader: true, hasTrajectory: true });
    assert.match(trajectory, /轨迹页签/);
    assert.doesNotMatch(trajectory, /assistant-session-title-text/);
});

test("会话头部沿用忙碌禁用，归档先进入加载再打开抽屉", () => {
    const calls = [];
    const props = headerProps({
        useSessionHeader: true,
        setArchiveLoading: (value) => calls.push(["loading", value]),
        setArchiveOpen: (value) => calls.push(["open", value]),
    });
    const element = WorkspaceHeader(props);
    const archive = findElement(element, (node) => node.props?.children === "我的归档");
    archive.props.onClick();
    assert.deepEqual(calls, [
        ["loading", true],
        ["open", true],
    ]);
    const busy = WorkspaceHeader({ ...props, sessionBusy: true });
    assert.equal(
        findElement(busy, (node) => node.props?.["aria-label"] === "新建会话").props.disabled,
        true,
    );
    assert.equal(
        findElement(busy, (node) => node.props?.["aria-label"] === "更多操作").props.disabled,
        true,
    );
});

test("输入区轨迹切换只隐藏挂载，只有会话变化才更换 Composer key", () => {
    const normal = composerFixture(),
        hidden = composerFixture({ conversationView: "trajectory" });
    assert.equal(normal.view.props.hidden, false);
    assert.equal(hidden.view.props.hidden, true);
    assert.equal(normal.composer.type, hidden.composer.type);
    assert.equal(normal.composer.key, hidden.composer.key);
    assert.notEqual(
        normal.composer.key,
        composerFixture({ activeSessionId: "other" }).composer.key,
    );
    assert.equal(composerFixture({ activeSessionId: undefined }).composer.key, "new-session");
});

test("输入禁用与提示按审批、模型切换、未配置模型和会话操作排序", () => {
    const cases = [
        [{ hasPendingApproval: true, modelBusy: true }, "请先完成当前表单或审批"],
        [{ modelBusy: true, models: [] }, "正在切换模型，请稍候…"],
        [{ models: [] }, "请先配置并启用模型"],
        [{ sessionAction: { type: "delete", session: { id: "session" } } }, "请先完成当前会话操作"],
    ];
    for (const [props, message] of cases) {
        const f = composerFixture(props);
        assert.equal(f.composer.props.disabled, true);
        assert.equal(f.composer.props.placeholder, message);
    }
    assert.equal(composerFixture({ archiveBusy: true }).composer.props.disabled, true);
    assert.equal(composerFixture({ activeRunId: "run" }).composer.props.loading, true);
});

test("模型绑定优先会话选择，缺失会话绑定时回到默认模型", () => {
    assert.equal(composerFixture().composer.props.modelSlot.props.modelId, "selected");
    assert.equal(
        composerFixture({ sessions: [] }).composer.props.modelSlot.props.modelId,
        "default",
    );
    assert.equal(
        composerFixture({ sessions: [], models: [] }).composer.props.modelSlot.props.modelId,
        null,
    );
    assert.equal(
        composerFixture({ hasPendingApproval: true }).composer.props.modelSlot.props.disabled,
        true,
    );
});

test("刷新模型成功更新列表，失败转为受控提示", async () => {
    const success = composerFixture();
    success.composer.props.modelSlot.props.onRefreshModels();
    await flush();
    assert.deepEqual(success.models, [{ id: "fresh" }]);
    const failure = composerFixture(
        {},
        {
            listModels: async () => {
                throw new Error("private error");
            },
        },
    );
    failure.composer.props.modelSlot.props.onRefreshModels();
    await flush();
    assert.equal(failure.errors.at(-1), "刷新模型列表失败。");
});

test("模型切换成功更新对应会话，失败保留绑定且最终释放忙碌状态", async () => {
    const success = composerFixture();
    success.composer.props.modelSlot.props.onChange("next");
    assert.deepEqual(success.busy, [true]);
    await flush();
    assert.deepEqual(success.calls, [["update", "session", { modelId: "next" }]]);
    assert.equal(success.sessions[0].modelId, "next");
    assert.deepEqual(success.busy, [true, false]);
    const failure = composerFixture(
        {},
        {
            updateSession: async () => {
                throw new Error("denied");
            },
        },
    );
    failure.composer.props.modelSlot.props.onChange("next");
    await flush();
    assert.equal(failure.sessions[0].modelId, "selected");
    assert.match(failure.errors.at(-1), /模型切换失败/);
    assert.deepEqual(failure.busy, [true, false]);
    const noSession = composerFixture({ activeSessionId: undefined });
    noSession.composer.props.modelSlot.props.onChange("next");
    assert.deepEqual(noSession.calls, []);
});

test("附件回调绑定当前会话及取消信号，缺少任一能力时不提供上传入口", async () => {
    const calls = [],
        controller = new AbortController(),
        file = { name: "test.csv" };
    const policy = { maxFiles: 1 };
    const port = {
        uploadAttachment: async (...args) => {
            calls.push(["upload", ...args]);
        },
        removeAttachment: async (...args) => {
            calls.push(["remove", ...args]);
        },
    };
    const f = composerFixture({ attachmentPolicy: policy }, port);
    await f.composer.props.onUploadAttachment(file, controller.signal);
    await f.composer.props.onRemoveAttachment("file");
    assert.deepEqual(calls, [
        ["upload", "session", file, controller.signal],
        ["remove", "session", "file"],
    ]);
    for (const overrides of [{ activeSessionId: undefined }, { attachmentPolicy: undefined }])
        assert.equal(
            composerFixture({ attachmentPolicy: policy, ...overrides }, port).composer.props
                .onUploadAttachment,
            undefined,
        );
    assert.equal(
        composerFixture({ attachmentPolicy: policy }, { uploadAttachment: port.uploadAttachment })
            .composer.props.onUploadAttachment,
        undefined,
    );
});

test("偏好、提交及取消插槽透传原参数和提交结果", async () => {
    const calls = [];
    const f = composerFixture(
        {},
        {
            expressionPreferences: async (input) => {
                calls.push(input);
                return input;
            },
        },
    );
    const preference = { language: "zh" },
        files = [{ id: "file" }];
    assert.deepEqual(await f.composer.props.preferencesSlot.props.request(preference), preference);
    assert.equal(await f.composer.props.onSubmit("question", files), false);
    f.composer.props.onCancel();
    assert.deepEqual(calls, [preference]);
    assert.deepEqual(f.calls, [["submit", "question", files], ["cancel"]]);
    assert.equal(composerFixture().composer.props.preferencesSlot, undefined);
});
