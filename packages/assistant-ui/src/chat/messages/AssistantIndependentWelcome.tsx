import { AssistantBrandIcon } from "../../AssistantBrandIcon.js";
import { ChevronRight, MessageCircleMore, Sparkles } from "lucide-react";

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
            onClick={() => onPrompt("请介绍当前页面，并告诉我可以向你询问哪些问题。")}
          >
            <span className="assistant-panel-start-action-icon" aria-hidden="true">
              <MessageCircleMore />
            </span>
            <span className="assistant-panel-start-action-copy">
              <strong>智能问答</strong>
              <span>快速获取答案</span>
            </span>
            <ChevronRight className="assistant-panel-start-arrow" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="assistant-panel-start-action assistant-panel-start-action--task"
            onClick={() => onPrompt("我想完成一项工作，请先询问我的目标，再帮我梳理具体步骤。")}
          >
            <span className="assistant-panel-start-action-icon" aria-hidden="true">
              <Sparkles />
            </span>
            <span className="assistant-panel-start-action-copy">
              <strong>任务助手</strong>
              <span>协助完成工作</span>
            </span>
            <ChevronRight className="assistant-panel-start-arrow" aria-hidden="true" />
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className={`assistant-independent-welcome assistant-independent-welcome--${variant}`}>
      <header className="assistant-web-welcome-hero">
        <span className="assistant-web-welcome-mark" aria-hidden="true">
          <AssistantBrandIcon />
        </span>
        <h1 className="assistant-web-welcome-title">{title}</h1>
      </header>
    </section>
  );
}
