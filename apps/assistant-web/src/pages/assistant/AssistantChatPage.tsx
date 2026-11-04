/** 助手Chat分页模块，负责 pages/assistant 下的实现。 */

import { AgUiChatAgentPort, type AssistantApiTransport } from "@assistant/assistant-transport";
import { ChatWorkspace } from "@assistant/assistant-ui";
import { useMemo } from "react";

import { assistantAppName } from "../../config/brand.js";

/** 渲染助手Chat分页组件。 */
export function AssistantChatPage({
    transport,
    profileKey,
}: {
    transport: AssistantApiTransport;
    profileKey: string;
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
