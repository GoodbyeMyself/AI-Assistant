/** 执行时间线折叠区的摘要文案与默认展开策略。 */

import type { PublicExecutionStep } from "../chat/state/types.js";

/**
 * 根据 Run 状态、步骤集合与是否已开始输出正文，生成时间线标题与是否默认展开。
 */
export function executionPresentation(
    steps: readonly PublicExecutionStep[],
    status: "loading" | "success" | "error" | "abort",
    answering: boolean,
    idleSeconds = 0,
) {
    // 以下标志从消息 status 与公开步骤推导，供 label / defaultOpen 优先级使用。
    const running = status === "loading";
    const activity = steps.filter((step) => step.key !== "run");
    const failedCount = activity.filter(
        (step) => step.status === "error" || step.continuation?.outcome === "error",
    ).length;
    const failed =
        failedCount > 0 || steps.some((step) => step.key === "run" && step.status === "error");

    // 历史还原时 run 步骤标题为「执行已暂停」，与 live interrupt 的 waiting 区分。
    const historicalPause = steps.find((step) => step.key === "run")?.title === "执行已暂停";

    // 非运行中且存在 pending 步骤（含审批/表单），需要用户操作。
    const waiting = !running && !historicalPause && steps.some((step) => step.status === "pending");

    const complete = activity.filter(
        (step) => step.status === "success" || step.continuation?.outcome === "success",
    ).length;
    const summary = failedCount
        ? `已结束 ${complete + failedCount} 个步骤 · ${failedCount} 步失败`
        : `已完成 ${complete} 个步骤`;

    // Run 已结束但工具步仍为 loading，且非审批/跨 Run 延续占位。
    const unconfirmed = activity.some(
        (step) => step.status === "loading" && !step.interaction && !step.continuation,
    );

    // 用户已对某工具步做出批准/拒绝，后续结果在 resumed Run。
    const continued = activity.some(
        (step) =>
            step.interaction?.status === "approved" || step.interaction?.status === "rejected",
    );

    const submitting = activity.some((step) => step.interaction?.status === "submitting");

    const waitingForProgress =
        running &&
        !failed &&
        idleSeconds >= 30 &&
        !steps.some(
            (step) =>
                step.status === "pending" ||
                step.interaction?.status === "pending" ||
                step.interaction?.status === "submitting",
        );

    // 使用真实事件推导阶段，期间仍保留长时间等待提示。
    const activeStep = activity.findLast((step) => step.status === "loading");
    const activeStage = activeStep?.key.startsWith("attachment:")
        ? "正在读取附件"
        : activeStep?.key.startsWith("tool:")
          ? "正在调用工具，等待结果"
          : activeStep
            ? "正在执行协作任务"
            : activity.length
              ? "正在处理执行结果"
              : "正在理解请求";

    const label =
        status === "abort"
            ? "执行已停止"
            : status === "error" || (running && failed)
              ? "执行遇到问题"
              : waiting
                ? submitting
                    ? "正在提交决定"
                    : "等待你的操作"
                : running
                  ? waitingForProgress
                      ? `仍在等待响应 · 已等待 ${Math.floor(idleSeconds)} 秒`
                      : answering
                        ? "正在整理回答"
                        : activeStage
                  : historicalPause
                    ? "历史暂停阶段，后续结果见继续运行"
                    : unconfirmed
                      ? "执行已结束，部分步骤状态未确认"
                      : continued
                        ? "决定已提交，后续执行见继续运行"
                        : activity.length > 0
                          ? summary
                          : "分析完成 · 无工具调用记录";

    // 说明当前动作；工具结果正文与原始参数只留在各自的展示入口。
    let progress: string | undefined;
    if (
        running &&
        !failed &&
        !waitingForProgress &&
        !steps.some(
            (step) => step.status === "pending" || step.interaction?.status === "submitting",
        )
    ) {
        if (activeStep?.key.startsWith("attachment:")) {
            progress = `我正在读取「${activeStep.title}」，看看有哪些内容可以用来回答你的问题。`;
        } else if (activeStep?.key.startsWith("tool:")) {
            progress =
                activeStep.title === "调用受控业务能力"
                    ? "我已把请求交给工具，等结果回来后再继续。"
                    : `我正在${activeStep.title}，等结果回来后再继续。`;
        } else if (activeStep) {
            progress = "我已发起协作任务，正在等结果返回。";
        } else if (answering || activity.length) {
            progress = "我在整理已经拿到的信息。";
        } else {
            progress = "我先看看这个问题需要哪些信息。";
        }
    }

    return {
        running,
        progress,
        waitingForProgress,
        activity,
        label,
        defaultOpen: waiting || (!answering && (status === "error" || failed || running)),
        phase: `${status}:${answering}:${failed}:${waiting}`,
        active: running && !failed,
        runDetail: steps.find((step) => step.key === "run")?.detail,
    };
}
