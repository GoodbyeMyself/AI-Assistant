/** 批准展示模块，负责 src/execution 下的实现。 */

import type { ApprovalRequest, PublicExecutionStep } from "../chat/state/types.js";

/** Correlate by public call ID only; never guess that the last tool owns an approval. */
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
