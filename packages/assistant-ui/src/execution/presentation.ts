import type { PublicExecutionStep } from "../chat/state/types.js";

export function executionPresentation(
  steps: readonly PublicExecutionStep[],
  status: "loading" | "success" | "error" | "abort",
  answering: boolean,
) {
  const running = status === "loading";
  const failed = steps.some((step) => step.status === "error");
  const waiting = !running && steps.some((step) => step.status === "pending");
  const activity = steps.filter((step) => step.key !== "run");
  const complete = activity.filter((step) => step.status === "success").length;
  const unconfirmed = activity.some((step) => step.status === "loading");
  const label =
    status === "abort"
      ? "执行已停止"
      : status === "error" || failed
        ? "执行遇到问题"
        : waiting
          ? "等待你的操作"
          : running
            ? answering
              ? "正在整理回答"
              : "思考中"
            : unconfirmed
              ? "执行已结束，部分步骤状态未确认"
              : activity.length > 0
                ? `已完成 ${complete} 个步骤`
                : "分析完成 · 无工具调用记录";
  return {
    running,
    activity,
    label,
    defaultOpen: status === "error" || failed || waiting || (running && !answering),
    phase: `${status}:${answering}:${failed}:${waiting}`,
    active: running && !failed,
    runDetail: steps.find((step) => step.key === "run")?.detail,
  };
}
