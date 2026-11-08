/** 可折叠的公开执行时间线：工具步骤 Trace 与 Run 级状态摘要。 */

import { useState } from "react";

import type { ApprovalRequest, PublicExecutionStep } from "../chat/state/types.js";
import { approvalExecutionSteps } from "./approval-presentation.js";
import { ReasoningContent, ReasoningRoot, ReasoningTrigger } from "../components/reasoning.js";
import { ThinkingIndicator } from "../components/thinking-indicator.js";
import { Trace } from "../components/ui/trace.js";
import { ToolExecutionStep } from "./ToolExecutionStep.js";
import { useExecutionWait } from "./useExecutionWait.js";
import { executionPresentation } from "./presentation.js";

export function ExecutionTimeline({
    steps,
    status,
    answering = false,
    approvals = [],
    answer,
    progressKey = "",
}: {
    steps: PublicExecutionStep[];
    status: "loading" | "success" | "error" | "abort";
    answering?: boolean;
    answer?: string;
    progressKey?: string;
    approvals?: readonly ApprovalRequest[];
}) {
    const currentSteps = approvalExecutionSteps(steps, approvals);
    const observing =
        status === "loading" &&
        !approvals.some(
            (approval) => approval.status === "pending" || approval.status === "submitting",
        ) &&
        !currentSteps.some((step) => step.status === "pending");
    const idleSeconds = useExecutionWait(progressKey, observing);
    const view = executionPresentation(currentSteps, status, answering, idleSeconds);

    // phase 变化时回到默认展开策略；用户手动折叠/展开在同 phase 内保留。
    const [disclosure, setDisclosure] = useState<{ phase: string; open: boolean }>();
    const open = disclosure?.phase === view.phase ? disclosure.open : view.defaultOpen;
    const historyNote =
        view.runDetail === "历史执行记录；工具完成表示调用返回，不代表业务最终成功。";
    // 失败详情和对话正文相同时，只在正文展示一次。
    const duplicatesAnswer = status === "error" && view.runDetail?.trim() === answer?.trim();
    if (steps.length === 0 && !view.running) return null;

    return (
        <section className="assistant-ai-elements assistant-execution" aria-label="公开执行过程">
            <ReasoningRoot
                variant="ghost"
                open={open}
                onOpenChange={(next) => setDisclosure({ phase: view.phase, open: next })}
            >
                <ReasoningTrigger active={view.active} label={view.label} />
                <ReasoningContent fade={false}>
                    <div className="assistant-execution-content">
                        {view.activity.length === 0 && view.running ? (
                            <ThinkingIndicator
                                label={
                                    view.waitingForProgress
                                        ? view.label
                                        : answering
                                          ? "正在整理回答"
                                          : "正在分析请求"
                                }
                                role="status"
                            />
                        ) : null}
                        <Trace>
                            {view.activity.map((step) => (
                                <ToolExecutionStep
                                    key={step.key}
                                    step={step}
                                    running={view.running}
                                />
                            ))}
                        </Trace>
                        {view.activity.length === 0 && !view.running ? (
                            <p className="assistant-execution-detail">
                                本次运行未收到公开的工具或协作调用记录。
                            </p>
                        ) : null}
                        {view.runDetail && !historyNote && !duplicatesAnswer ? (
                            <p className="assistant-execution-detail">{view.runDetail}</p>
                        ) : null}
                        {!view.running &&
                        view.activity.some((step) => step.status === "success") ? (
                            <div className="assistant-execution-note-card" role="note">
                                <span className="assistant-execution-note-label">
                                    {historyNote ? "历史记录" : "执行记录"}
                                </span>
                                <span className="assistant-execution-note-text">
                                    调用返回，业务结果以实际确认为准
                                </span>
                            </div>
                        ) : null}
                    </div>
                </ReasoningContent>
            </ReasoningRoot>
        </section>
    );
}
