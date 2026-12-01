/** 会话操作菜单与分页页脚；只生成展示与操作回调，不持有状态。 */
import type { SessionDto } from "@assistant/assistant-transport";
import { DeleteOutlined, EditOutlined, InboxOutlined } from "@ant-design/icons";
import { IconFont } from "../../components/IconFont.js";
import { Button, Spin } from "antd";
import type { SessionAction } from "./SessionActionDialog.js";
import type { SessionPageState } from "./session-pages.js";

interface SessionMenuOptions {
    sessions: SessionDto[];
    sessionBusy: boolean;
    archiveBusy: boolean;
    archiveOpen: boolean;
    archiveLoading: boolean;
    changeSessionArchive: (sessionId: string, archived: boolean) => Promise<void>;
    setSessionListOpen: (open: boolean) => void;
    setSessionAction: (action: SessionAction) => void;
}

/** 创建最近会话菜单，保留操作条件和原有对话框切换顺序。 */
export function createSessionMenu({
    sessions,
    sessionBusy,
    archiveBusy,
    archiveOpen,
    archiveLoading,
    changeSessionArchive,
    setSessionListOpen,
    setSessionAction,
}: SessionMenuOptions) {
    /** 最近会话的操作菜单。 */
    const sessionMenu = (conversation: { key: string }) => ({
        trigger: (
            <Button
                type="text"
                size="small"
                icon={<IconFont name="more" />}
                aria-label={`会话操作：${sessions.find((session) => session.id === conversation.key)?.title ?? "会话"}`}
            />
        ),
        items: [
            { key: "rename", label: "重命名", icon: <EditOutlined /> },
            {
                key: "archive",
                label: "归档",
                icon: <InboxOutlined />,
                disabled: sessionBusy || archiveBusy || (archiveOpen && archiveLoading),
            },
            { key: "delete", label: "删除", icon: <DeleteOutlined />, danger: true },
        ],
        onClick: ({ key }: { key: string }) => {
            const session = sessions.find((item) => item.id === conversation.key);
            if (session === undefined || archiveBusy) return;
            if (key === "archive") {
                void changeSessionArchive(session.id, true);
                return;
            }
            if (key !== "rename" && key !== "delete") return;
            setSessionListOpen(false);
            setSessionAction({ type: key, session });
        },
    });

    return sessionMenu;
}

/** 根据会话数量和分页状态展示加载、重试或已全部加载提示。 */
export function SessionListFooter({
    sessions,
    sessionPage,
    loadMoreSessions,
}: {
    sessions: readonly SessionDto[];
    sessionPage: SessionPageState;
    loadMoreSessions: () => Promise<void>;
}) {
    return sessions.length > 0 || sessionPage.hasMore || sessionPage.error ? (
        <div className="assistant-session-page-footer" aria-live="polite">
            {sessionPage.loading ? (
                <span role="status">
                    <Spin size="small" /> 正在加载会话…
                </span>
            ) : sessionPage.error || sessionPage.hasMore ? (
                <Button size="small" type="text" onClick={() => void loadMoreSessions()}>
                    {sessionPage.error ?? "加载更多会话"}
                </Button>
            ) : (
                <span>已显示全部会话</span>
            )}
        </div>
    ) : null;
}
