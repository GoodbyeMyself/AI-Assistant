/** 展示模块，负责 src/execution 下的实现。 */

import type { PublicExecutionStep } from "../chat/state/types.js";

/** 提供执行展示。 */
export function executionPresentation(
    steps: readonly PublicExecutionStep[],
    status: "loading" | "success" | "error" | "abort",
    answering: boolean,
) {
    const running = status === "loading";
    const failed = steps.some((step) => step.status === "error");
    const historicalPause = steps.find((step) => step.key === "run")?.title === "执行已暂停";
    const waiting = !running && !historicalPause && steps.some((step) => step.status === "pending");
    const activity = steps.filter((step) => step.key !== "run");
    const complete = activity.filter((step) => step.status === "success").length;
    const unconfirmed = activity.some(
        (step) => step.status === "loading" && !step.interaction && !step.continuation,
    );
    const continued = activity.some(
        (step) =>
            step.interaction?.status === "approved" || step.interaction?.status === "rejected",
    );
    const submitting = activity.some((step) => step.interaction?.status === "submitting");
    const label =
        status === "abort"
            ? "执行已停止"
            : status === "error" || failed
              ? "执行遇到问题"
              : waiting
                ? submitting
                    ? "正在提交决定"
                    : "等待你的操作"
                : running
                  ? answering
                      ? "正在整理回答"
                      : "思考中"
                  : historicalPause
                    ? "历史暂停阶段，后续结果见继续运行"
                    : unconfirmed
                      ? "执行已结束，部分步骤状态未确认"
                      : continued
                        ? "决定已提交，后续执行见继续运行"
                        : activity.length > 0
                          ? `已完成 ${complete} 个步骤`
                          : "分析完成 · 无工具调用记录";
    return {
        running,
        activity,
        label,
        defaultOpen: waiting || (!answering && (status === "error" || failed || running)),
        phase: `${status}:${answering}:${failed}:${waiting}`,
        active: running && !failed,
        runDetail: steps.find((step) => step.key === "run")?.detail,
    };
}
