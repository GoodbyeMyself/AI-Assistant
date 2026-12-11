/** 将待处理审批映射到对应 tool 步骤与 Run 级摘要。 */

import type { ApprovalRequest, PublicExecutionStep } from "../chat/state/types.js";

/**
 * 仅通过 interrupt 上的 toolCallId 与步骤 key 关联；
 * 不用“最后一条工具”等启发式猜测审批归属。
 */
export function approvalExecutionSteps(
    steps: readonly PublicExecutionStep[],
    approvals: readonly ApprovalRequest[],
): PublicExecutionStep[] {
    const settled =
        approvals.length > 0 &&
        approvals.every((item) => item.status === "approved" || item.status === "rejected");

    return steps.map((step): PublicExecutionStep => {
        if (step.key === "run" && step.status !== "error" && approvals.length > 0)
            return settled
                ? {
                      ...step,
                      title: "决定已提交",
                      status: "success",
                      detail: "本次决定已提交，执行结果请查看后续运行记录。",
                  }
                : { ...step, title: "等待你的操作", status: "pending" };

        const approval = approvals.find(
            (item) => item.toolCallId !== undefined && step.key === `tool:${item.toolCallId}`,
        );

        if (!approval || step.status === "success" || step.status === "error") return step;

        return {
            ...step,
            interaction: {
                kind: approval.reason === "a2ui_form" ? "form" : "confirmation",
                status: approval.status,
            },
        };
    });
}
