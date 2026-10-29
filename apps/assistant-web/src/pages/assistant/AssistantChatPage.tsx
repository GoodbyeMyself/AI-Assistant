import { AgUiChatAgentPort, type AssistantApiTransport } from "@assistant/assistant-transport";
import { ChatWorkspace } from "@assistant/assistant-ui";
import { useMemo } from "react";

import { assistantAppName } from "../../config/brand.js";
import type { Profile } from "../../config/identity.js";

export function AssistantChatPage({
  transport,
  profileKey,
}: {
  transport: AssistantApiTransport;
  profileKey: Profile;
}) {
  const chatTransport = useMemo(() => new AgUiChatAgentPort(transport), [transport]);
  return (
    <div className="assistant-web-chat-host">
      <ChatWorkspace
        key={profileKey}
        transport={chatTransport}
        workspaceClassName="codex-workspace"
        headingTitle={assistantAppName}
        sidebarHeader={<span title={assistantAppName}>Copilot AI</span>}
        mode="standalone"
      />
    </div>
  );
}
