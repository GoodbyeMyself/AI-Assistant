/** 工具展示模块，负责 src/execution 下的实现。 */

import type { PublicExecutionStep } from "../chat/state/types.js";

/** Present existing public metadata, never imply that an identifier is tool output. */
export function toolPresentation(step: PublicExecutionStep, running: boolean) {
    const tool = step.key.startsWith("tool:");
    const name = tool ? step.detail?.replace(/^业务能力\s*·\s*/, "").trim() : undefined;
    const interaction = step.interaction;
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
    if (step.continuation)
        return {
            title: `${action} ${step.continuation.outcome === "error" ? "后续运行中调用失败" : "已在后续运行返回"}`,
            status: step.continuation.outcome === "error" ? ("error" as const) : undefined,
            active: false,
            tool,
            metadata,
        };
    if (interaction) {
        const label =
            interaction.status === "approved"
                ? interaction.kind === "form"
                    ? "已提交表单，后续执行见继续运行"
                    : "已确认，后续执行见继续运行"
                : interaction.status === "rejected"
                  ? "已拒绝，后续处理见继续运行"
                  : interaction.status === "submitting"
                    ? "正在提交"
                    : interaction.kind === "form"
                      ? "待填写表单"
                      : "待确认";
        return {
            title: `${action} ${label}`,
            status: "pending" as const,
            active: false,
            tool,
            metadata,
        };
    }
    return { title, status, active, tool, metadata };
}
