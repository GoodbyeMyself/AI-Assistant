import type { ChatAgentPort } from "@assistant/assistant-transport";
import type { AgUiEvent, HostNavigationAction, A2uiFormAction } from "@assistant/contracts";
import { RobotOutlined, UserOutlined } from "@ant-design/icons";
import { Actions, Bubble, Think } from "@ant-design/x";
import { Avatar, Space } from "antd";

import { AssistantIndependentWelcome } from "./AssistantIndependentWelcome.js";
import { MessageAttachments } from "./MessageAttachments.js";
import { useAnswerPresentation } from "./useAnswerPresentation.js";
import { useState } from "react";

import { EvidencePanel } from "../evidence/EvidencePanel.js";
import { ExecutionTimeline } from "../execution/ExecutionTimeline.js";
import { AssistantViewRenderer } from "../view/AssistantViewRenderer.js";
import { ApprovalCard } from "./ApprovalCard.js";
import { A2uiFormCard } from "./A2uiFormCard.js";
import type { ApprovalRequest, ChatMessage } from "./types.js";

const bubbleRoles = {
  user: {
    placement: "end" as const,
    variant: "filled" as const,
    shape: "corner" as const,
    avatar: (
      <Avatar style={{ backgroundColor: "#91caff", color: "#0958d9" }} icon={<UserOutlined />} />
    ),
    styles: {
      content: {
        backgroundColor: "#e6f4ff",
        color: "rgba(0, 0, 0, 0.88)",
      },
    },
  },
  ai: {
    placement: "start" as const,
    variant: "shadow" as const,
    shape: "corner" as const,
    footerPlacement: "outer-start" as const,
    avatar: (
      <Avatar style={{ backgroundColor: "#fde3cf", color: "#f56a00" }} icon={<RobotOutlined />} />
    ),
    styles: {
      content: {
        backgroundColor: "#ffffff",
      },
    },
  },
};

function AssistantMessageActions({
  content,
  referenceIds,
}: {
  content: string;
  referenceIds: readonly string[];
}) {
  const [feedback, setFeedback] = useState<"default" | "dislike" | "like">("default");
  const text = content
    .trim()
    .replace(/\[\[evidence:([^\]\r\n]*)\]\]/g, (_marker: string, referenceId: string) => {
      const index = referenceIds.indexOf(referenceId);
      return index >= 0 ? `[${index + 1}]` : "";
    });
  if (text.length === 0) return null;
  return (
    <Actions
      className="assistant-message-actions"
      items={[
        { key: "copy", actionRender: <Actions.Copy text={text} /> },
        {
          key: "feedback",
          actionRender: <Actions.Feedback value={feedback} onChange={setFeedback} />,
        },
      ]}
    />
  );
}

function AssistantMessageBody({
  message,
  transport,
  onApproval,
  onHostAction,
  compactEvidenceOverlay,
}: {
  message: ChatMessage;
  transport: ChatAgentPort<AgUiEvent>;
  onApproval: (
    approval: ApprovalRequest,
    decision: "approved" | "rejected",
    form?: A2uiFormAction,
  ) => void;
  onHostAction?: (action: HostNavigationAction) => void;
  compactEvidenceOverlay?: boolean;
}) {
  const presentation = useAnswerPresentation(message.content, message.status);
  const answerText = presentation.text.trim();
  const isStreaming = message.status === "loading";
  const showStructuredResults = !isStreaming && !presentation.presenting;

  return (
    <Space orientation="vertical" size={12} className="assistant-message-content">
      {isStreaming && answerText.length === 0 ? (
        <Think
          className="assistant-think"
          title="思考中"
          loading={answerText.length === 0}
          blink={answerText.length > 0}
          defaultExpanded
        >
          {answerText.length === 0
            ? "正在理解你的问题并编排可信业务能力…"
            : "正在整理结论，请稍候…"}
        </Think>
      ) : null}
      <ExecutionTimeline steps={message.executionSteps} status={message.status} />
      <EvidencePanel
        answer={presentation.text}
        streaming={isStreaming || presentation.presenting}
        referenceIds={message.evidenceIds}
        transport={transport}
        {...(compactEvidenceOverlay ? { compactOverlay: true } : {})}
      />
      {showStructuredResults
        ? message.views.map((view) => (
            <AssistantViewRenderer
              key={view.viewId}
              value={view}
              {...(onHostAction === undefined ? {} : { onHostAction })}
            />
          ))
        : null}
      {message.approvals.map((approval) =>
        approval.form === undefined ? (
          <ApprovalCard key={approval.id} approval={approval} onDecision={onApproval} />
        ) : (
          <A2uiFormCard key={approval.id} approval={approval} onDecision={onApproval} />
        ),
      )}
    </Space>
  );
}

export function MessageList({
  messages,
  transport,
  objectName,
  prompts,
  onPrompt,
  onApproval,
  onHostAction,
  compactEvidenceOverlay,
  welcomeVariant,
  welcomeTitle,
  welcomeDescription,
}: {
  messages: ChatMessage[];
  transport: ChatAgentPort<AgUiEvent>;
  objectName?: string;
  prompts?: readonly string[];
  onPrompt?: (value: string) => void;
  compactEvidenceOverlay?: boolean;
  welcomeVariant?: "panel" | "independent";
  welcomeTitle?: string;
  welcomeDescription?: string;
  onApproval: (
    approval: ApprovalRequest,
    decision: "approved" | "rejected",
    form?: A2uiFormAction,
  ) => void;
  onHostAction?: (action: HostNavigationAction) => void;
}) {
  if (
    messages.length === 0 &&
    prompts !== undefined &&
    onPrompt !== undefined &&
    welcomeVariant === "independent"
  )
    return (
      <AssistantIndependentWelcome
        variant="independent"
        title={welcomeTitle ?? "有什么我能帮你的吗？"}
        description={
          welcomeDescription ?? "基于当前页面与授权数据，协助你完成质量、趋势与异常分析。"
        }
        {...(objectName === undefined ? {} : { objectName })}
        prompts={prompts}
        onPrompt={onPrompt}
      />
    );
  if (
    messages.length === 0 &&
    prompts !== undefined &&
    onPrompt !== undefined &&
    welcomeVariant === "panel"
  )
    return (
      <AssistantIndependentWelcome
        variant="panel"
        title={welcomeTitle ?? "有什么我能帮你的吗？"}
        description={welcomeDescription ?? "结合当前页面上下文，快速开始可信分析。"}
        {...(objectName === undefined ? {} : { objectName })}
        prompts={prompts}
        onPrompt={onPrompt}
      />
    );
  if (messages.length === 0)
    return (
      <AssistantIndependentWelcome
        title={welcomeTitle ?? "有什么我能帮你的吗？"}
        description={
          welcomeDescription ?? "选择业务对象或带上页面上下文后，询问数据质量、趋势或异常。"
        }
        {...(objectName === undefined ? {} : { objectName })}
        prompts={[]}
        onPrompt={() => {}}
      />
    );
  return (
    <Bubble.List
      className="assistant-message-list"
      autoScroll
      role={bubbleRoles}
      items={messages.map((message) => {
        const isAssistant = message.role === "assistant";
        const showActions =
          isAssistant && message.status !== "loading" && message.content.trim().length > 0;
        return {
          key: message.id,
          role: isAssistant ? "ai" : "user",
          status: message.status,
          streaming: message.status === "loading",
          ...(showActions
            ? {
                footer: (
                  <AssistantMessageActions
                    content={message.content}
                    referenceIds={message.evidenceIds}
                  />
                ),
              }
            : {}),
          content: isAssistant ? (
            <AssistantMessageBody
              message={message}
              transport={transport}
              onApproval={onApproval}
              {...(compactEvidenceOverlay ? { compactEvidenceOverlay: true } : {})}
              {...(onHostAction === undefined ? {} : { onHostAction })}
            />
          ) : (
            <Space orientation="vertical" size={8}>
              {message.content}
              {message.sessionId && Boolean(message.attachments?.length) && (
                <MessageAttachments
                  files={message.attachments!}
                  sessionId={message.sessionId}
                  transport={transport}
                />
              )}
            </Space>
          ),
        };
      })}
    />
  );
}
