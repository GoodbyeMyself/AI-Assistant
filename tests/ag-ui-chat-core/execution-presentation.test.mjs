/** 验证执行展示的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";

import { executionPresentation } from "../../packages/assistant-ui/src/execution/presentation.ts";

const run = { key: "run", title: "分析完成", status: "success" };
const tool = { key: "tool:one", title: "调用受控业务能力", status: "success" };

test("summary counts actual operations without counting the run marker", () => {
    const view = executionPresentation([run, tool], "success", true);
    assert.equal(view.label, "已完成 1 个步骤");
    assert.deepEqual(view.activity, [tool]);
    assert.equal(view.defaultOpen, false);
});

test("successful run does not hide a failed tool", () => {
    const view = executionPresentation([run, { ...tool, status: "error" }], "success", true);
    assert.equal(view.label, "执行遇到问题");
    assert.equal(view.defaultOpen, false);
    assert.equal(view.active, false);
});

test("approval interrupts remain visible and are not labelled completed", () => {
    const view = executionPresentation([{ ...run, status: "pending" }, tool], "success", true);
    assert.equal(view.label, "等待你的操作");
    assert.equal(view.defaultOpen, true);
});

test("cancellation and missing tool results never become completed steps", () => {
    const steps = [run, { ...tool, status: "loading" }];
    assert.equal(executionPresentation(steps, "abort", false).label, "执行已停止");
    assert.equal(
        executionPresentation(steps, "success", true).label,
        "执行已结束，部分步骤状态未确认",
    );
});

test("execution expands while working and collapses when the answer starts", () => {
    const before = executionPresentation([], "loading", false);
    const after = executionPresentation([], "loading", true);
    assert.equal(before.defaultOpen, true);
    assert.equal(after.defaultOpen, false);
    assert.notEqual(before.phase, after.phase);
});

test("terminal error detail remains available even with no tool activity", () => {
    const view = executionPresentation(
        [{ ...run, status: "error", detail: "请求失败" }],
        "error",
        false,
    );
    assert.equal(view.runDetail, "请求失败");
    assert.equal(view.defaultOpen, true);
});

test("a run without tool events is explicit and never invents tool steps", () => {
    const view = executionPresentation([run], "success", true);
    assert.equal(view.label, "分析完成 · 无工具调用记录");
    assert.deepEqual(view.activity, []);
});

test("failure collapses once content is available while keeping its error label and manual disclosure", () => {
    const steps = [{ ...run, status: "error", detail: "GRAPH_RECURSION_LIMIT" }, tool];
    const before = executionPresentation(steps, "error", false);
    const after = executionPresentation(steps, "error", true);
    assert.equal(before.defaultOpen, true);
    assert.equal(after.defaultOpen, false);
    assert.equal(after.label, "执行遇到问题");
    assert.equal(after.runDetail, "GRAPH_RECURSION_LIMIT");
    assert.notEqual(before.phase, after.phase);
});
