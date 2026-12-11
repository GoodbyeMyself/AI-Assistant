/** 验证引用的行为与边界。 */

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { citationMarkdown } from "../../packages/assistant-ui/dist/evidence/citation-markdown.js";

const require = createRequire(new URL("../../packages/assistant-ui/package.json", import.meta.url));
const markdownRequire = createRequire(require.resolve("@ant-design/x-markdown"));
const { Marked } = markdownRequire("marked");
const current = "mcp_11111111-1111-4111-8111-111111111111";
const other = "mcp_22222222-2222-4222-8222-222222222222";
const marker = `[[evidence:${current}]]`;

/** 渲染当前状态。 */
const render = (text, references = [current], streaming = false) =>
    new Marked(citationMarkdown(references, streaming)).parse(text);

test("repeated citations keep the same message-local source index, including tables", () => {
    const html = render(
        `事实${marker}，另一事实${marker}\n\n|字段|内容|\n|---|---|\n|值|事实${marker}|`,
    );
    assert.equal((html.match(/data-index="0"/g) ?? []).length, 3);
    assert.ok(!html.includes(current));
    assert.match(render(marker, [other, current]), /data-index="1"/);
});

test("fabricated and cross-message references never become source buttons", () => {
    assert.ok(!render(`[[evidence:${other}]]`).includes("assistant-evidence"));
    assert.ok(!render(marker, []).includes("assistant-evidence"));
    assert.ok(!render('[[evidence:"><img src=x onerror=bad>]]').includes("<img"));
});

test("code, links, ordinary numeric brackets and escaped markers remain ordinary Markdown", () => {
    for (const text of [
        `\`${marker}\``,
        `\`\`\`text\n${marker}\n\`\`\``,
        `[label ${marker}](/safe)`,
        `[label **强调** ${marker}](/safe)`,
        "数组 [1]",
        `\\[\\[evidence:${current}]]`,
    ]) {
        assert.ok(!render(text).includes("assistant-evidence"), text);
    }
});

test("a closed link or numeric bracket does not suppress a later citation", () => {
    for (const text of [
        `数组 [1] 后的事实${marker}`,
        `[label ${marker}](/safe) 后的事实${marker}`,
    ]) {
        const html = render(text);
        assert.equal((html.match(/data-index="0"/g) ?? []).length, 1, text);
    }
});

test("a split streamed marker remains hidden until its complete reference is available", () => {
    const partial = render(`事实[[evidence:${current.slice(0, 18)}`, [current], true);
    assert.ok(!partial.includes("mcp_"));
    assert.ok(!partial.includes("assistant-evidence"));
    assert.match(render(`事实${marker}`, [current], true), /data-index="0"/);
});
