import {
  AlertOutlined,
  ArrowRightOutlined,
  LineChartOutlined,
  SafetyCertificateOutlined,
} from "@ant-design/icons";
import type { ReactNode } from "react";

const welcomeIllustrationUrl = new URL("../../src/assets/welcome-robot.png", import.meta.url).href;

const promptIcons: ReactNode[] = [
  <LineChartOutlined />,
  <AlertOutlined />,
  <SafetyCertificateOutlined />,
];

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
  if (variant === "independent") {
    const highlight = title.indexOf("帮你");
    return (
      <section className="assistant-independent-welcome assistant-independent-welcome--independent">
        <header className="assistant-web-welcome-hero">
          <div
            className="assistant-web-welcome-art"
            style={{ backgroundImage: `url("${welcomeIllustrationUrl}")` }}
            aria-hidden="true"
          />
          <h1 className="assistant-web-welcome-title">
            {highlight >= 0 ? (
              <>
                {title.slice(0, highlight)}
                <em>帮你</em>
                {title.slice(highlight + 2)}
              </>
            ) : (
              title
            )}
          </h1>
          <p className="assistant-web-welcome-description">{description}</p>
          {objectName ? (
            <p className="assistant-independent-welcome-object">当前对象 · {objectName}</p>
          ) : null}
        </header>
        {prompts.length > 0 ? (
          <div className="assistant-web-welcome-recommendations">
            <h2 className="assistant-web-welcome-label">为你推荐</h2>
            <div className="assistant-web-welcome-grid">
              {prompts.map((label, index) => (
                <button
                  type="button"
                  className="assistant-web-welcome-card"
                  data-tone={index % 3}
                  key={label + index}
                  onClick={() => onPrompt(label)}
                >
                  <span className="assistant-web-welcome-card-icon" aria-hidden="true">
                    {promptIcons[index % promptIcons.length]}
                  </span>
                  <span className="assistant-web-welcome-card-title">{label}</span>
                  <span className="assistant-web-welcome-card-arrow" aria-hidden="true">
                    <ArrowRightOutlined />
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </section>
    );
  }
  const primary = title;

  return (
    <div className={`assistant-independent-welcome assistant-independent-welcome--${variant}`}>
      <header className="assistant-independent-welcome-hero">
        <span
          className="assistant-panel-welcome-art"
          style={{ backgroundImage: `url("${welcomeIllustrationUrl}")` }}
          aria-hidden="true"
        />
        <div className="assistant-independent-welcome-heading">
          <h1 className="assistant-independent-welcome-title">{primary}</h1>
          <p className="assistant-independent-welcome-description">{description}</p>
          {objectName ? (
            <p className="assistant-independent-welcome-object">当前对象 · {objectName}</p>
          ) : null}
        </div>
      </header>
      {prompts.length > 0 ? (
        <section className="assistant-panel-recommendations" aria-label="推荐问题">
          <h2 className="assistant-panel-recommendations-title">为你推荐</h2>
          <div className="assistant-panel-recommendations-list">
            {prompts.map((label, index) => (
              <button
                type="button"
                className="assistant-panel-recommendation"
                data-tone={index % 3}
                key={label + index}
                onClick={() => onPrompt(label)}
              >
                <span className="assistant-panel-recommendation-icon" aria-hidden="true">
                  {promptIcons[index % promptIcons.length]}
                </span>
                <span className="assistant-panel-recommendation-copy">
                  <span className="assistant-panel-recommendation-label">{label}</span>
                </span>
                <span className="assistant-panel-recommendation-arrow" aria-hidden="true">
                  <ArrowRightOutlined />
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
