/** 助手IndependentWelcome模块，负责 chat/messages 下的实现。 */

import { AssistantBrandIcon } from "../../AssistantBrandIcon.js";
import { ChevronRight, PencilLine, Search, ShieldCheck } from "lucide-react";

/** 渲染助手IndependentWelcome组件。 */
export function AssistantIndependentWelcome({
    title,
    variant = "independent",
    onPrompt,
}: {
    title: string;
    description: string;
    objectName?: string;
    prompts: readonly string[];
    onPrompt: (value: string) => void;
    variant?: "independent" | "panel";
}) {
    if (variant === "panel") {
        return (
            <section className="assistant-independent-welcome assistant-independent-welcome--panel assistant-panel-start">
                <header className="assistant-panel-start-heading">
                    <span className="assistant-panel-start-mark" aria-hidden="true">
                        <AssistantBrandIcon />
                    </span>
                    <h1>你好，有什么可以帮你？</h1>
                    <p>从想法到行动，让 AI 成为你的工作搭档。</p>
                </header>
                <div className="assistant-panel-start-actions">
                    <button
                        type="button"
                        className="assistant-panel-start-action"
                        onClick={() =>
                            onPrompt("请介绍你能为我做什么，以及当前页面有哪些可以向你询问的问题。")
                        }
                    >
                        <span className="assistant-panel-start-action-icon" aria-hidden="true">
                            <Search />
                        </span>
                        <span className="assistant-panel-start-action-copy">
                            <strong>智能问答</strong>
                            <span>了解助手能为你做什么</span>
                        </span>
                        <ChevronRight className="assistant-panel-start-arrow" aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        className="assistant-panel-start-action assistant-panel-start-action--guide"
                        onClick={() =>
                            onPrompt(
                                "请指导我如何把问题说清楚，告诉我需要补充哪些目标、背景和条件，并给一个提问示例。",
                            )
                        }
                    >
                        <span className="assistant-panel-start-action-icon" aria-hidden="true">
                            <PencilLine />
                        </span>
                        <span className="assistant-panel-start-action-copy">
                            <strong>提问指南</strong>
                            <span>把问题说清楚，更快得到答案</span>
                        </span>
                        <ChevronRight className="assistant-panel-start-arrow" aria-hidden="true" />
                    </button>
                </div>
                <p className="assistant-panel-start-safety">
                    <ShieldCheck aria-hidden="true" />
                    <span>涉及数据修改时，会先请你确认</span>
                </p>
            </section>
        );
    }
    return (
        <section
            className={`assistant-independent-welcome assistant-independent-welcome--${variant}`}
        >
            <header className="assistant-web-welcome-hero">
                <span className="assistant-web-welcome-mark" aria-hidden="true">
                    <AssistantBrandIcon />
                </span>
                <h1 className="assistant-web-welcome-title">{title}</h1>
            </header>
        </section>
    );
}
