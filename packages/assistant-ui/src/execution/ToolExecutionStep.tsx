/** 展示一条公开执行步骤的名称、图标和状态。 */

import { CheckIcon, CircleAlertIcon, Clock3Icon, LoaderCircleIcon } from "lucide-react";

import type { PublicExecutionStep } from "../chat/state/types.js";
import { formatExecutionDuration } from "./duration.js";
import { toolPresentation } from "./tool-presentation.js";

const stepIcons = {
    success: CheckIcon,
    error: CircleAlertIcon,
    pending: Clock3Icon,
    running: LoaderCircleIcon,
};

export function ToolExecutionStep({
    step,
    running,
}: {
    step: PublicExecutionStep;
    running: boolean;
}) {
    const view = toolPresentation(step, running);
    const Icon = stepIcons[view.status];
    const duration = formatExecutionDuration(step.durationMs);

    return (
        <li className="assistant-execution-step" data-status={view.status}>
            <div className="assistant-execution-step-heading">
                <Icon
                    aria-hidden="true"
                    className={
                        view.status === "running"
                            ? "animate-spin motion-reduce:animate-none"
                            : undefined
                    }
                />
                <span title={view.identifier}>{view.label}</span>
            </div>
            <div className="assistant-execution-step-status">
                <span>{view.detail}</span>
                {duration && <span className="assistant-execution-step-duration">{duration}</span>}
            </div>
        </li>
    );
}
