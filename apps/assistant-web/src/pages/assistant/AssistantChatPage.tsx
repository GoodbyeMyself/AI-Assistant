/** 独立 Web 壳中的主对话页，将 transport 适配为 AG-UI ChatWorkspace。 */

import { AgUiChatAgentPort, type AssistantApiTransport } from "@assistant/assistant-transport";
import { ChatWorkspace } from "@assistant/assistant-ui";
import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";

import { assistantAppName } from "../../config/brand.js";
import { TrajectoryScopeView } from "../run-traces/TrajectoryScopeView.js";

export function AssistantChatPage({
    transport,
    profileKey,
    isAdmin,
}: {
    transport: AssistantApiTransport;
    profileKey: string;
    isAdmin: boolean;
}) {
    const [params] = useSearchParams();
    const initialSessionId = params.get("session") ?? undefined;
    // transport 引用变化时才重建 AG-UI 端口，避免 ChatWorkspace 无意义 remount。
    const chatTransport = useMemo(() => new AgUiChatAgentPort(transport), [transport]);
    return (
        <div className="assistant-web-chat-host">
            <ChatWorkspace
                key={initialSessionId ? `${profileKey}:${initialSessionId}` : profileKey}
                initialSessionId={initialSessionId}
                transport={chatTransport}
                workspaceClassName="codex-workspace"
                headingTitle={assistantAppName}
                sidebarHeader={<span title={assistantAppName}>Copilot AI</span>}
                mode="standalone"
                showArchiveDrawer
                renderTrajectory={({ sessionId, activeRunId, latestRunId }) =>
                    sessionId ? (
                        <TrajectoryScopeView
                            key={sessionId + ":" + profileKey}
                            scope={{ kind: "session", id: sessionId }}
                            transport={transport}
                            isAdmin={isAdmin}
                            activeRunId={activeRunId}
                            latestRunId={latestRunId}
                        />
                    ) : (
                        <div className="trajectory-empty">
                            新会话还没有轨迹，发送消息后即可查看。
                        </div>
                    )
                }
            />
        </div>
    );
}
