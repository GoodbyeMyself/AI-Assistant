/** 验证消息layout的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import Module, { createRequire } from "node:module";

const require = createRequire(new URL("../../packages/assistant-ui/package.json", import.meta.url));
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

// This is a message-composition unit test, not a browser Markdown integration test.
// The locked Markdown package imports CSS and skips its DOMPurify renderer without
// a DOM. Isolate that leaf instead of changing production imports/sanitization.
const markdownPath = require.resolve("@ant-design/x-markdown");
const previousMarkdown = require.cache[markdownPath];
const markdownDouble = new Module(markdownPath);
markdownDouble.filename = markdownPath;
markdownDouble.loaded = true;

/** 渲染PlainMarkdown组件。 */
const PlainMarkdown = ({ content }) =>
    React.createElement("div", { "data-test-markdown": true }, content);
markdownDouble.exports = { __esModule: true, XMarkdown: PlainMarkdown, default: PlainMarkdown };
require.cache[markdownPath] = markdownDouble;
let MessageList;
try {
    ({ MessageList } =
        await import("../../packages/assistant-ui/dist/chat/messages/MessageList.js"));
} finally {
    if (previousMarkdown) require.cache[markdownPath] = previousMarkdown;
    else delete require.cache[markdownPath];
}

const reference = "mcp_11111111-1111-4111-8111-111111111111";
const message = {
    id: "answer",
    role: "assistant",
    content: "正文内容",
    status: "success",
    evidenceIds: [reference],
    approvals: [],
    executionSteps: [{ key: "run", title: "完成", status: "success" }],
    views: [
        {
            viewId: "22222222-2222-4222-8222-222222222222",
            viewType: "chart.echarts",
            schemaVersion: "1",
            title: "图表内容",
            evidenceIds: [reference],
            data: {
                chartType: "bar",
                categories: ["A"],
                series: [{ name: "记录数", values: [2] }],
                aggregation: "count",
                showLabels: false,
                stacked: false,
                collectedAt: "2026-11-01T00:00:00Z",
            },
        },
    ],
};

/** 渲染当前状态。 */
function render(...messages) {
    return renderToStaticMarkup(
        React.createElement(MessageList, {
            messages,
            transport: {},
            onApproval: () => {},
        }),
    );
}

test("message composition with a Markdown test double renders the answer before the chart", () => {
    const html = render(message);
    assert.ok(html.indexOf("正文内容") >= 0);
    assert.ok(html.indexOf("正文内容") < html.indexOf("图表内容"));
    // 来源从正文引用进入，消息底部不再重复列出查询依据。
    assert.equal(html.includes("数据来源 ·"), false);
    assert.equal(html.includes("本轮执行未完成，下方仅为已生成的部分结果"), false);
});

test("a failed run preserves the chart after the partial-result disclosure", () => {
    const html = render({ ...message, status: "error", content: "本轮执行达到图步骤上限" });
    assert.ok(html.indexOf("本轮执行达到图步骤上限") < html.indexOf("图表内容"));
    assert.ok(html.indexOf("本轮执行未完成，下方仅为已生成的部分结果") < html.indexOf("图表内容"));
    assert.equal(html.includes("数据来源 ·"), false);
});

test("user and assistant messages render without avatar containers", () => {
    const html = render(
        { ...message, id: "request", role: "user", content: "用户消息", views: [] },
        message,
    );
    assert.match(html, /ant-bubble-end/);
    assert.match(html, /ant-bubble-start/);
    assert.match(html, /用户消息/);
    assert.match(html, /正文内容/);
    assert.doesNotMatch(html, /ant-bubble-avatar/);
});
