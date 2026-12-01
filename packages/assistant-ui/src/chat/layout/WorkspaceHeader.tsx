/** 工作区三种头部布局；接收状态和插槽，不持有生命周期或业务状态。 */
import type { ReactNode } from "react";
import { FolderOutlined, InboxOutlined, PlusOutlined } from "@ant-design/icons";
import { IconFont } from "../../components/IconFont.js";
import { Button, Divider, Dropdown } from "antd";
import { AssistantBrandIcon } from "../../components/AssistantBrandIcon.js";
import type { SessionAction } from "../sessions/SessionActionDialog.js";
import type { createSessionMenu } from "../sessions/session-navigation.js";

type ActiveSessionMenu = ReturnType<ReturnType<typeof createSessionMenu>>;

interface WorkspaceHeaderProps {
    panelLayout: boolean;
    useSessionHeader: boolean;
    resolvedHeading: string;
    hasTrajectory: boolean;
    conversationTabs: ReactNode;
    activeSessionTitle: string;
    showArchiveDrawer: boolean;
    archiveBusy: boolean;
    sidebarHeader: ReactNode;
    sessionListButton: ReactNode;
    activeSessionMenu: ActiveSessionMenu | undefined;
    sessionBusy: boolean;
    sessionAction: SessionAction | undefined;
    createSession: () => Promise<string | undefined>;
    setArchiveLoading: (loading: boolean) => void;
    setArchiveOpen: (open: boolean) => void;
}

/** 按原分支渲染独立会话、嵌入面板或默认头部，操作仍委托父级。 */
export function WorkspaceHeader({
    panelLayout,
    useSessionHeader,
    resolvedHeading,
    hasTrajectory,
    conversationTabs,
    activeSessionTitle,
    showArchiveDrawer,
    archiveBusy,
    sidebarHeader,
    sessionListButton,
    activeSessionMenu,
    sessionBusy,
    sessionAction,
    createSession,
    setArchiveLoading,
    setArchiveOpen,
}: WorkspaceHeaderProps) {
    return (
        <header
            className={
                panelLayout
                    ? "assistant-chat-header assistant-chat-header--panel"
                    : useSessionHeader
                      ? "assistant-chat-header assistant-chat-header--session"
                      : "assistant-chat-header"
            }
        >
            {useSessionHeader ? (
                <>
                    <h1 className="assistant-sr-only">{resolvedHeading}</h1>
                    {hasTrajectory ? (
                        conversationTabs
                    ) : (
                        <div className="assistant-session-title">
                            <FolderOutlined aria-hidden />
                            <span
                                className="assistant-session-title-text"
                                title={activeSessionTitle}
                            >
                                {activeSessionTitle}
                            </span>
                        </div>
                    )}
                    <div className="assistant-session-actions">
                        {showArchiveDrawer && (
                            <Button
                                type="text"
                                icon={<InboxOutlined />}
                                disabled={archiveBusy}
                                onClick={() => {
                                    setArchiveLoading(true);
                                    setArchiveOpen(true);
                                }}
                            >
                                我的归档
                            </Button>
                        )}
                        {sidebarHeader !== undefined && (
                            <span className="assistant-mobile-session-list">
                                {sessionListButton}
                            </span>
                        )}
                        <Dropdown
                            trigger={["click"]}
                            placement="bottomRight"
                            disabled={
                                !activeSessionMenu || sessionBusy || sessionAction !== undefined
                            }
                            menu={{
                                items: activeSessionMenu?.items ?? [],
                                onClick: ({ key }) => activeSessionMenu?.onClick({ key }),
                            }}
                        >
                            <Button
                                type="text"
                                icon={<IconFont name="more" />}
                                aria-label="更多操作"
                                disabled={
                                    !activeSessionMenu || sessionBusy || sessionAction !== undefined
                                }
                            />
                        </Dropdown>
                        <Divider orientation="vertical" />
                        <Button
                            type="text"
                            icon={<PlusOutlined />}
                            aria-label="新建会话"
                            title="新建会话"
                            disabled={sessionBusy || sessionAction !== undefined}
                            onClick={() => void createSession()}
                        />
                    </div>
                </>
            ) : panelLayout ? (
                <>
                    <div className="assistant-panel-brand">
                        <span className="assistant-heading-mark" aria-hidden="true">
                            <AssistantBrandIcon />
                        </span>
                        <h1 className="assistant-panel-brand-name" title={resolvedHeading}>
                            {resolvedHeading}
                        </h1>
                    </div>
                    <div className="assistant-header-actions">
                        <Button
                            type="text"
                            className="assistant-header-icon"
                            icon={<PlusOutlined />}
                            aria-label="新建会话"
                            title="新建会话"
                            disabled={sessionBusy || sessionAction !== undefined}
                            onClick={() => void createSession()}
                        />
                        {sessionListButton}
                    </div>
                </>
            ) : (
                <div className="assistant-heading">
                    <span className="assistant-heading-mark" aria-hidden="true">
                        AI
                    </span>
                    <div>
                        <span className="assistant-eyebrow">TRUSTED BUSINESS AI</span>
                        <h1>{resolvedHeading}</h1>
                        <small>基于当前页面上下文提供可信回答</small>
                    </div>
                </div>
            )}
        </header>
    );
}
