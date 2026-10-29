import { useState } from "react";

import type { PublicExecutionStep } from "../chat/types.js";
import { ReasoningContent, ReasoningRoot, ReasoningTrigger } from "../components/reasoning.js";
import { ThinkingIndicator } from "../components/thinking-indicator.js";
import { Trace } from "../components/ui/trace.js";
import { ToolExecutionStep } from "./ToolExecutionStep.js";
import { executionPresentation } from "./presentation.js";

export function ExecutionTimeline({
  steps,
  status,
  answering = false,
}: {
  steps: PublicExecutionStep[];
  status: "loading" | "success" | "error" | "abort";
  answering?: boolean;
}) {
  const view = executionPresentation(steps, status, answering);
  const [disclosure, setDisclosure] = useState<{ phase: string; open: boolean }>();
  const open = disclosure?.phase === view.phase ? disclosure.open : view.defaultOpen;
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
                label={answering ? "正在整理回答" : "正在分析请求"}
                role="status"
              />
            ) : null}
            <Trace>
              {view.activity.map((step) => (
                <ToolExecutionStep key={step.key} step={step} running={view.running} />
              ))}
            </Trace>
            {view.activity.length === 0 && !view.running ? (
              <p className="assistant-execution-detail">本次运行未收到公开的工具或协作调用记录。</p>
            ) : null}
            {view.runDetail ? <p className="assistant-execution-detail">{view.runDetail}</p> : null}
            {view.activity.length > 0 ? (
              <span className="assistant-private-note">仅展示公开的工具与协作状态</span>
            ) : null}
          </div>
        </ReasoningContent>
      </ReasoningRoot>
    </section>
  );
}
