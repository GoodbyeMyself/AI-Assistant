/** 可折叠的公开执行时间线：工具步骤 Trace 与 Run 级状态摘要。 */

import { CompressOutlined } from "@ant-design/icons";
import { useState } from "react";

import type { ApprovalRequest, PublicExecutionStep } from "../chat/state/types.js";
import { approvalExecutionSteps } from "./approval-presentation.js";
import { ReasoningContent, ReasoningRoot, ReasoningTrigger } from "../components/reasoning.js";
import { ThinkingIndicator } from "../components/thinking-indicator.js";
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
    const compactionProgress = view.commentary.findLast(
        (step) =>
            step.key.startsWith("commentary:compaction-started:") ||
            step.key.startsWith("commentary:compaction-stopped:"),
    );
    // 手动命令从提交起显示专用状态，避免等待服务端摘要事件时回退到思考中。
    const manualCompacting = steps.some(
        (step) => step.key === "run" && step.title === "正在压缩上下文",
    );
    const compacting =
        status === "loading" &&
        (manualCompacting ||
            compactionProgress?.key.startsWith("commentary:compaction-started:") === true) &&
        !view.commentary.some((step) => step.key.startsWith("commentary:manual-compaction:"));
    const compactionSeconds = useExecutionWait(
        manualCompacting ? "manual-compaction" : (compactionProgress?.key ?? ""),
        compacting,
    );

    // phase 变化时回到默认展开策略；用户手动折叠/展开在同 phase 内保留。
    const [disclosure, setDisclosure] = useState<{ phase: string; open: boolean }>();
    const open = disclosure?.phase === view.phase ? disclosure.open : view.defaultOpen;
    const historyNote =
        view.runDetail === "历史执行记录；工具完成表示调用返回，不代表业务最终成功。";
    // 失败详情和对话正文相同时，只在正文展示一次。
    const duplicatesAnswer = status === "error" && view.runDetail?.trim() === answer?.trim();
    if (steps.length === 0 && !view.running) return null;

    return (
        <section
            className="assistant-ai-elements assistant-execution"
            data-status={status}
            aria-label="公开执行过程"
        >
            {compacting && (
                <p className="assistant-context-compaction" role="status">
                    <CompressOutlined
                        className="animate-pulse motion-reduce:animate-none"
                        aria-hidden
                    />
                    <span className="shimmer motion-reduce:animate-none">
                        正在压缩上下文{compactionSeconds >= 10 && " · 可能需要几分钟"}
                    </span>
                </p>
            )}
            {view.commentary
                .filter((step) => !step.key.startsWith("commentary:compaction-"))
                .map((step) =>
                    step.key.startsWith("commentary:auto-compaction:") ||
                    step.key.startsWith("commentary:manual-compaction:") ? (
                        <p className="assistant-context-compaction" key={step.key} role="status">
                            <CompressOutlined aria-hidden />
                            {step.title}
                        </p>
                    ) : (
                        <p className="assistant-execution-progress" key={step.key}>
                            {step.title}
                        </p>
                    ),
                )}
            {compacting ||
            view.commentary.some((step) =>
                step.key.startsWith("commentary:manual-compaction:"),
            ) ? null : (
                <ReasoningRoot
                    variant="ghost"
                    open={open}
                    onOpenChange={(next) => setDisclosure({ phase: view.phase, open: next })}
                >
                    <ReasoningTrigger active={view.active} label={view.label} />
                    <ReasoningContent fade={false}>
                        <div className="assistant-execution-content">
                            {view.running &&
                            view.activity.length === 0 &&
                            view.commentary.length === 0 &&
                            !view.runDetail ? (
                                <ThinkingIndicator label="正在分析需求" role="status" />
                            ) : null}
                            {view.activity.length > 0 ? (
                                <ul className="assistant-execution-steps" aria-label="执行步骤">
                                    {view.activity.map((step) => (
                                        <ToolExecutionStep
                                            key={step.key}
                                            step={step}
                                            running={view.running}
                                        />
                                    ))}
                                </ul>
                            ) : null}
                            {view.activity.length === 0 && !view.running ? (
                                <p className="assistant-execution-detail">
                                    本次运行未收到公开的工具或协作调用记录。
                                </p>
                            ) : null}
                            {view.runDetail && !historyNote && !duplicatesAnswer ? (
                                <p className="assistant-execution-detail">{view.runDetail}</p>
                            ) : null}
                        </div>
                    </ReasoningContent>
                </ReasoningRoot>
            )}
        </section>
    );
}
