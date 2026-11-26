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
    const view = executionPresentation(
        [run, tool, { ...tool, key: "tool:failed", status: "error" }],
        "success",
        true,
    );
    assert.equal(view.label, "已结束 2 个步骤 · 1 步失败");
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

test("等待状态在 30 秒出现，新进展及结束后恢复，审批等待不参与", () => {
    const loading = { ...run, status: "loading" };
    assert.equal(executionPresentation([loading], "loading", false, 29).waitingForProgress, false);
    const idle = executionPresentation([loading], "loading", false, 30);
    assert.equal(idle.label, "仍在等待响应 · 已等待 30 秒");
    assert.equal(idle.active, true);
    assert.equal(executionPresentation([loading], "loading", false, 0).label, "正在理解请求");
    for (const status of ["success", "error", "abort"]) {
        assert.equal(executionPresentation([run], status, false, 60).waitingForProgress, false);
    }
    assert.equal(
        executionPresentation([{ ...run, status: "pending" }], "loading", false, 60).waitingForProgress,
        false,
    );
    assert.equal(
        executionPresentation([{
            ...loading,
            interaction: { kind: "form", status: "submitting" },
        }], "loading", false, 60).waitingForProgress,
        false,
    );
});

test("实时阶段随附件、工具和回答推进", () => {
    const attachment = { key: "attachment:fixture", title: "fixture.txt", status: "loading" };
    assert.equal(executionPresentation([run, attachment], "loading", false).label, "正在读取附件");
    assert.match(executionPresentation([run, attachment], "loading", false).progress, /fixture\.txt/);
    assert.equal(executionPresentation([run, attachment], "loading", false, 35).progress, undefined);
    assert.equal(executionPresentation([run, attachment], "abort", false).progress, undefined);
    const completed = { ...attachment, status: "success" };
    const activeTool = { ...tool, status: "loading" };
    const queryTool = { ...activeTool, title: "查询数据质量趋势" };
    assert.match(executionPresentation([run, queryTool], "loading", false).progress, /查询数据质量趋势/);
    assert.equal(executionPresentation([run, completed, activeTool], "loading", false).label, "正在调用工具，等待结果");
    assert.equal(executionPresentation([run, completed, tool], "loading", false).label, "正在处理执行结果");
    assert.equal(executionPresentation([run, completed, tool], "loading", true).label, "正在整理回答");
});
