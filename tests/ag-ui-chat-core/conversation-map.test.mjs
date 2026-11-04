/** 验证conversation映射的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
    conversationMapEntries,
    conversationMapPosition,
} from "../../packages/assistant-ui/dist/chat/messages/conversation-map/model.js";
import { ConversationMap } from "../../packages/assistant-ui/dist/chat/messages/conversation-map/ConversationMap.js";
const require = createRequire(new URL("../../packages/assistant-ui/package.json", import.meta.url));
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

test("turn map groups resumed assistant replies under user turns using public text only", () => {
    const entries = conversationMapEntries([
        { id: "greeting", role: "assistant", content: "greeting" },
        {
            id: "q1",
            role: "user",
            content: "第一个问题\n继续",
            executionSteps: [{ detail: "private tool parameter" }],
        },
        { id: "a1", role: "assistant", content: "已暂停 [[evidence:mcp_reference]]" },
        { id: "a2", role: "assistant", content: "继续运行完成" },
        { id: "q2", role: "user", content: "", attachments: [{ name: "说明.pdf" }] },
        { id: "a3", role: "assistant", content: "文件回答" },
    ]);
    assert.deepEqual(entries, [
        { id: "q1", title: "第一个问题 继续", preview: "已暂停 继续运行完成" },
        { id: "q2", title: "说明.pdf", preview: "文件回答" },
    ]);
    assert.equal(JSON.stringify(entries).includes("private tool parameter"), false);
    assert.equal(JSON.stringify(entries).includes("mcp_reference"), false);
    assert.equal(
        conversationMapEntries([{ id: "q", role: "user", content: "长".repeat(200) }])[0].title
            .length,
        91,
    );
    assert.deepEqual(conversationMapEntries([]), []);
});

test("reading an assistant reply keeps its user turn active and marks both visible turns at boundaries", () => {
    const bounds = [
        { id: "q1", top: 0, bottom: 200 },
        { id: "q2", top: 200, bottom: 500 },
    ];
    assert.deepEqual(conversationMapPosition(bounds, { top: 90, bottom: 150 }), {
        activeId: "q1",
        visibleIds: ["q1"],
    });
    assert.deepEqual(conversationMapPosition(bounds, { top: 170, bottom: 240 }), {
        activeId: "q2",
        visibleIds: ["q1", "q2"],
    });
    assert.deepEqual(conversationMapPosition(bounds, { top: 300, bottom: 450 }), {
        activeId: "q2",
        visibleIds: ["q2"],
    });
    assert.deepEqual(conversationMapPosition(bounds, { top: 300, bottom: 300 }), {
        activeId: undefined,
        visibleIds: [],
    });
});

test("navigation rail exposes one labelled button per turn, active state and escaped plain-text titles", () => {
    const html = renderToStaticMarkup(
        React.createElement(ConversationMap, {
            entries: [
                { id: "one", title: "<script>title</script>", preview: "public answer" },
                { id: "two", title: "第二轮", preview: "" },
            ],
            activeId: "one",
            visibleIds: ["one"],
            onSelect: () => {},
        }),
    );
    assert.equal((html.match(/<button/g) ?? []).length, 2);
    assert.ok(html.includes('aria-label="对话导航"'));
    assert.ok(html.includes('aria-current="step"'));
    assert.equal(html.includes("<script>"), false);
    assert.equal(
        renderToStaticMarkup(
            React.createElement(ConversationMap, {
                entries: [],
                activeId: undefined,
                visibleIds: [],
                onSelect: () => {},
            }),
        ),
        "",
    );
});
