import type { PublicExecutionStep } from "../chat/state/types.js";

/** Present existing public metadata, never imply that an identifier is tool output. */
export function toolPresentation(step: PublicExecutionStep, running: boolean) {
  const tool = step.key.startsWith("tool:");
  const name = tool ? step.detail?.replace(/^业务能力\s*·\s*/, "").trim() : undefined;
  const active = running && step.status === "loading";
  const failed = step.status === "error";
  const pending = step.status === "pending" || (!running && step.status === "loading");
  const status = failed
    ? ("error" as const)
    : active
      ? ("running" as const)
      : pending
        ? ("pending" as const)
        : undefined;
  const action = tool ? name || "工具" : "协作任务";
  const title = failed
    ? `${action} 执行失败`
    : active
      ? `正在调用 ${action}`
      : step.status === "pending"
        ? `等待处理 ${action}`
        : pending
          ? `${action} 状态未确认`
          : `${tool ? "已调用" : "已完成"} ${action}`;
  const metadata = name
    ? `工具标识：${name}`
    : step.detail
      ? `${tool ? "调用详情" : "任务标识"}：${step.detail}`
      : undefined;
  return { title, status, active, tool, metadata };
}
