/** 单条公开执行步骤的标题、Trace 状态与可折叠元数据（非工具原始输出）。 */

import type { PublicExecutionStep } from "../chat/state/types.js";

/**
 * 将 PublicExecutionStep 映射为 ToolExecutionStep 可渲染的 view 模型。
 * 仅使用 Reducer 已写入的公开字段，不得把标识符当作业务结果展示。
 */
export function toolPresentation(step: PublicExecutionStep, running: boolean) {
    const tool = step.key.startsWith("tool:");
    const name = tool ? step.detail?.replace(/^业务能力\s*·\s*/, "").trim() : undefined;
    const interaction = step.interaction;

    const active = running && step.status === "loading";
    const failed = step.status === "error";

    // Run 已结束但步骤仍为 loading 时视为「状态未确认」，区别于 live 调用中的 active。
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

    // 跨 Run 延续：父 Run 中 loading 的工具步，结果已在子 Run 返回。
    if (step.continuation)
        return {
            title: `${action} ${step.continuation.outcome === "error" ? "后续运行中调用失败" : "已在后续运行返回"}`,
            status: step.continuation.outcome === "error" ? ("error" as const) : undefined,
            active: false,
            tool,
            metadata,
        };

    // 审批/表单挂在工具步上时，标题反映用户决定状态而非工具调用进度。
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
