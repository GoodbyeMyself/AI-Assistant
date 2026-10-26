import {
  AlertOutlined,
  LineChartOutlined,
  SafetyCertificateOutlined,
} from "@ant-design/icons";
import { Prompts } from "@ant-design/x";
import type { ReactNode } from "react";

import { AssistantBrandIcon } from "../AssistantBrandIcon.js";

const promptIcons: ReactNode[] = [
  <LineChartOutlined />,
  <AlertOutlined />,
  <SafetyCertificateOutlined />,
];

function splitWelcomeTitle(title: string): { primary: string; secondary?: string } {
  const parts = title.split("·").map((part) => part.trim()).filter((part) => part.length > 0);
  if (parts.length <= 1) return { primary: title };
  return { primary: parts[0]!, secondary: parts.slice(1).join(" · ") };
}

export function AssistantIndependentWelcome({
  title,
  description,
  objectName,
  prompts,
  onPrompt,
  variant = "independent",
}: {
  title: string;
  description: string;
  objectName?: string;
  prompts: readonly string[];
  onPrompt: (value: string) => void;
  variant?: "independent" | "panel";
}) {
  const { primary, secondary } =
    variant === "panel" ? { primary: title, secondary: undefined } : splitWelcomeTitle(title);
  const showSubtitle = variant === "independent" && secondary !== undefined;

  return (
    <div
      className={`assistant-independent-welcome assistant-independent-welcome--${variant}`}
    >
      <header className="assistant-independent-welcome-hero">
        <span className="assistant-independent-welcome-icon" aria-hidden>
          <AssistantBrandIcon />
        </span>
        <div className="assistant-independent-welcome-heading">
          <h1 className="assistant-independent-welcome-title">{primary}</h1>
          {showSubtitle ? (
            <p className="assistant-independent-welcome-subtitle">{secondary}</p>
          ) : null}
        </div>
        <p className="assistant-independent-welcome-description">{description}</p>
        {objectName ? (
          <p className="assistant-independent-welcome-object">当前对象 · {objectName}</p>
        ) : null}
      </header>
      {prompts.length > 0 ? (
        <Prompts
          className="assistant-independent-welcome-prompts"
          title="为你推荐"
          vertical
          fadeIn
          items={prompts.map((label, index) => ({
            key: String(index),
            icon: promptIcons[index % promptIcons.length],
            label,
          }))}
          onItemClick={({ data }) => {
            if (typeof data.label === "string" && data.label.length > 0) onPrompt(data.label);
          }}
        />
      ) : null}
    </div>
  );
}
