/** 工具执行步骤模块，负责 src/execution 下的实现。 */

import { LoaderCircleIcon, WorkflowIcon, WrenchIcon } from "lucide-react";

import type { PublicExecutionStep } from "../chat/state/types.js";
import { CodeBlock, CodeBlockContent } from "../components/ui/code-block.js";
import {
    TraceCollapsible,
    TraceCollapsibleContent,
    TraceCollapsibleTrigger,
    TraceIcon,
    TraceLine,
    TraceTitle,
} from "../components/ui/trace.js";
import { toolPresentation } from "./tool-presentation.js";

/** 渲染工具执行步骤组件。 */
export function ToolExecutionStep({
    step,
    running,
}: {
    step: PublicExecutionStep;
    running: boolean;
}) {
    const view = toolPresentation(step, running);
    const line = (
        <TraceLine {...(view.status === undefined ? {} : { status: view.status })}>
            <TraceIcon>
                {view.active ? (
                    <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />
                ) : view.tool ? (
                    <WrenchIcon />
                ) : (
                    <WorkflowIcon />
                )}
            </TraceIcon>
            <TraceTitle title={view.title}>{view.title}</TraceTitle>
        </TraceLine>
    );
    // Public metadata is available before the result, but it is not an output panel.
    if (view.active || !view.metadata) return <div>{line}</div>;
    return (
        <TraceCollapsible defaultOpen={step.status === "error"}>
            <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
            <TraceCollapsibleContent keepMounted>
                <CodeBlock size="sm" className="border-0 bg-muted">
                    <CodeBlockContent wrap className="max-h-64">
                        {view.metadata}
                    </CodeBlockContent>
                </CodeBlock>
            </TraceCollapsibleContent>
        </TraceCollapsible>
    );
}
