/** 验证工具展示的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { toolPresentation } from "../../packages/assistant-ui/src/execution/tool-presentation.ts";
import { approvalExecutionSteps } from "../../packages/assistant-ui/src/execution/approval-presentation.ts";
import { executionPresentation } from "../../packages/assistant-ui/src/execution/presentation.ts";

const tool = {
    key: "tool:example",
    title: "调用受控业务能力",
    detail: "业务能力 · example_tool",
    status: "success",
};

test("tool call title names the actual tool without a duplicate completed label", () => {
    const view = toolPresentation(tool, false);
    assert.equal(view.title, "已调用 example_tool");
    assert.equal(view.metadata, "工具标识：example_tool");
    assert.equal(view.status, undefined);
    assert.equal(view.tool, true);
});

test("missing result is not presented as successful after the run ends", () => {
    const view = toolPresentation({ ...tool, status: "loading" }, false);
    assert.equal(view.status, "pending");
    assert.match(view.title, /状态未确认/);
});

test("running and failed tools use their native Trace status", () => {
    assert.equal(toolPresentation({ ...tool, status: "loading" }, true).status, "running");
    const failed = toolPresentation({ ...tool, status: "error" }, false);
    assert.equal(failed.status, "error");
    assert.match(failed.title, /执行失败/);
});

test("subagent identifiers stay in explicitly labelled metadata, not output", () => {
    const view = toolPresentation(
        {
            key: "subagent:example",
            title: "协作智能体处理",
            detail: "opaque-run-id",
            status: "success",
        },
        false,
    );
    assert.equal(view.tool, false);
    assert.equal(view.metadata, "任务标识：opaque-run-id");
    assert.doesNotMatch(view.title, /opaque-run-id/);
});

test("pending confirmation, submitting and accepted continuation are distinct from unknown tool outcome", () => {
    const steps = [
        { key: "run", title: "等待你的确认", status: "pending" },
        { ...tool, key: "tool:delete-call", status: "loading" },
    ];
    const approval = {
        id: "approval",
        runId: "paused-run",
        toolCallId: "delete-call",
        reason: "mcp_business_write",
    };
    for (const [status, expected, heading] of [
        ["pending", "待确认", "等待你的操作"],
        ["submitting", "正在提交", "正在提交决定"],
        ["approved", "已确认", "决定已提交，后续执行见继续运行"],
        ["rejected", "已拒绝", "决定已提交，后续执行见继续运行"],
    ]) {
        const projected = approvalExecutionSteps(steps, [{ ...approval, status }]);
        const view = toolPresentation(projected[1], false);
        assert.ok(view.title.includes(expected));
        assert.doesNotMatch(view.title, /状态未确认|已调用/);
        assert.equal(view.active, false);
        assert.equal(executionPresentation(projected, "success", false).label, heading);
        assert.equal(projected[1].status, "loading"); // never invent a tool result
    }
    assert.equal(steps[0].status, "pending"); // presentation does not mutate source events
});

test("forms, unmatched IDs, historical pauses and actual tool results retain their meanings", () => {
    const steps = [
        { key: "run", title: "执行已暂停", status: "pending" },
        { ...tool, key: "tool:call", status: "loading" },
    ];
    const form = {
        id: "form",
        runId: "paused",
        toolCallId: "call",
        reason: "a2ui_form",
        status: "pending",
    };
    assert.match(
        toolPresentation(approvalExecutionSteps(steps, [form])[1], false).title,
        /待填写表单/,
    );
    const unmatched = approvalExecutionSteps(steps, [{ ...form, toolCallId: "other" }]);
    assert.match(toolPresentation(unmatched[1], false).title, /状态未确认/);
    assert.equal(
        executionPresentation(steps, "success", false).label,
        "历史暂停阶段，后续结果见继续运行",
    );
    for (const status of ["success", "error"]) {
        const result = approvalExecutionSteps([{ ...steps[1], status }], [form])[0];
        assert.equal(result.interaction, undefined);
        assert.equal(result.status, status);
    }
});
