import { AssistantBrandIcon } from "../AssistantBrandIcon.js";

export function AssistantIndependentWelcome({
  title,
  variant = "independent",
}: {
  title: string;
  description: string;
  objectName?: string;
  prompts: readonly string[];
  onPrompt: (value: string) => void;
  variant?: "independent" | "panel";
}) {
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
