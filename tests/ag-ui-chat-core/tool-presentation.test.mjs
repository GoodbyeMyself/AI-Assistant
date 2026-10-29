import assert from "node:assert/strict";
import test from "node:test";
import { toolPresentation } from "../../packages/assistant-ui/src/execution/tool-presentation.ts";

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
