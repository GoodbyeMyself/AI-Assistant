/** 将公开执行步骤投影成步骤名称与状态说明。 */

import type { PublicExecutionStep } from "../chat/state/types.js";

/**
 * 将 PublicExecutionStep 映射为 ToolExecutionStep 可渲染的 view 模型。
 * 仅使用 Reducer 已写入的公开字段，不得把标识符当作业务结果展示。
 */
export function toolPresentation(step: PublicExecutionStep, running: boolean) {
    if (step.key.startsWith("attachment:")) {
        return {
            label: `附件读取 · ${step.title}`,
            identifier: step.title,
            detail: step.detail,
            status:
                step.status === "loading"
                    ? running
                        ? ("running" as const)
                        : ("pending" as const)
                    : ("success" as const),
        };
    }
    const tool = step.key.startsWith("tool:");
    const name = tool ? step.detail?.replace(/^业务能力\s*·\s*/, "").trim() : undefined;
    const label =
        name === "platform_search_query_tools"
            ? "查找可用查询工具"
            : name?.replace(/^mcp_/, "").replaceAll("_", " ") || (tool ? "工具调用" : "协作任务");
    const identity = { label, identifier: name };

    // 跨 Run 延续：父 Run 中 loading 的工具步，结果已在子 Run 返回。
    if (step.continuation) {
        const failed = step.continuation.outcome === "error";
        return {
            ...identity,
            detail: failed ? "后续运行中调用失败" : "已在后续运行返回",
            status: failed ? ("error" as const) : ("success" as const),
        };
    }

    // 审批/表单挂在工具步上时，标题反映用户决定状态而非工具调用进度。
    const interaction = step.interaction;
    if (interaction) {
        const detail =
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
            ...identity,
            detail,
            status: "pending" as const,
        };
    }

    if (step.status === "error")
        return { ...identity, detail: "执行失败", status: "error" as const };
    if (step.status === "success")
        return { ...identity, detail: tool ? "已返回" : "已完成", status: "success" as const };
    if (running && step.status === "loading")
        return { ...identity, detail: "执行中", status: "running" as const };

    return {
        ...identity,
        detail: step.status === "pending" ? "等待处理" : "状态未确认",
        status: "pending" as const,
    };
}
