/** 独立 Web 壳中的主对话页，将 transport 适配为 AG-UI ChatWorkspace。 */

import { AgUiChatAgentPort, type AssistantApiTransport } from "@assistant/assistant-transport";
import { ChatWorkspace } from "@assistant/assistant-ui";
import { useMemo } from "react";

import { assistantAppName } from "../../config/brand.js";

export function AssistantChatPage({
    transport,
    profileKey,
}: {
    transport: AssistantApiTransport;
    profileKey: string;
}) {
    // transport 引用变化时才重建 AG-UI 端口，避免 ChatWorkspace 无意义 remount。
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
                showArchiveDrawer
            />
        </div>
    );
}
