import { CheckIcon, CircleAlertIcon, LoaderCircleIcon, PauseIcon, WrenchIcon } from "lucide-react";
import { useState } from "react";

import type { PublicExecutionStep } from "../chat/types.js";
import { ReasoningContent, ReasoningRoot, ReasoningTrigger } from "../components/reasoning.js";
import { ThinkingIndicator } from "../components/thinking-indicator.js";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "../components/ui/trace.js";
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
              {view.activity.map((step) => {
                const active = view.running && step.status === "loading";
                const traceStatus =
                  step.status === "error"
                    ? ("error" as const)
                    : step.status === "pending" || (!view.running && step.status === "loading")
                      ? ("pending" as const)
                      : active
                        ? ("running" as const)
                        : undefined;
                const stateLabel =
                  step.status === "success"
                    ? "已完成"
                    : step.status === "error"
                      ? "失败"
                      : step.status === "pending"
                        ? "待处理"
                        : active
                          ? "进行中"
                          : "状态未确认";
                const line = (
                  <TraceLine {...(traceStatus === undefined ? {} : { status: traceStatus })}>
                    <TraceIcon>
                      {active ? (
                        <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />
                      ) : step.status === "success" ? (
                        <CheckIcon />
                      ) : step.status === "error" ? (
                        <CircleAlertIcon />
                      ) : step.status === "pending" ? (
                        <PauseIcon />
                      ) : (
                        <WrenchIcon />
                      )}
                    </TraceIcon>
                    <TraceTitle>{step.title}</TraceTitle>
                    <TraceDescription>{stateLabel}</TraceDescription>
                  </TraceLine>
                );
                return step.detail ? (
                  <TraceCollapsible key={step.key}>
                    <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
                    <TraceCollapsibleContent keepMounted>
                      <p className="assistant-execution-detail">{step.detail}</p>
                    </TraceCollapsibleContent>
                  </TraceCollapsible>
                ) : (
                  <div key={step.key}>{line}</div>
                );
              })}
            </Trace>
            {view.runDetail ? <p className="assistant-execution-detail">{view.runDetail}</p> : null}
            <span className="assistant-private-note">仅展示公开的工具与协作状态</span>
          </div>
        </ReasoningContent>
      </ReasoningRoot>
    </section>
  );
}
