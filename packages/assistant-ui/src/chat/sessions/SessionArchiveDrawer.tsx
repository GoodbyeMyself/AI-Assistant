/** 无状态归档抽屉，保持原有浮层属性、加载反馈与恢复操作。 */
import type { SessionDto } from "@assistant/assistant-transport";
import { Button, Drawer } from "antd";
import { OperationFeedback } from "../../components/OperationFeedback.js";
import { ASSISTANT_OVERLAY_Z_INDEX } from "../../theme/theme.js";

interface ArchiveContentProps {
    archivedSessions: SessionDto[];
    archiveLoading: boolean;
    archiveError: boolean;
    restoreError: boolean;
    sessionBusy: boolean;
    archiveBusy: boolean;
    changeSessionArchive: (sessionId: string, archived: boolean) => Promise<void>;
}

/** 展示归档状态；恢复仍由父级动作通过共享端口提交。 */
export function SessionArchiveContent({
    archivedSessions,
    archiveLoading,
    archiveError,
    restoreError,
    sessionBusy,
    archiveBusy,
    changeSessionArchive,
}: ArchiveContentProps) {
    return (
        <div aria-live="polite">
            {restoreError && <OperationFeedback content="恢复会话失败，请重试。" />}
            {archiveLoading ? (
                <p className="assistant-session-menu-empty">正在加载归档…</p>
            ) : archiveError ? (
                <p className="assistant-session-menu-empty">归档加载失败，请重新展开。</p>
            ) : archivedSessions.length === 0 ? (
                <p className="assistant-session-menu-empty">暂无已归档会话</p>
            ) : (
                <ul className="assistant-session-archive-list">
                    {archivedSessions.map((session) => (
                        <li key={session.id}>
                            <span title={session.title}>{session.title}</span>
                            <Button
                                size="small"
                                type="link"
                                aria-label={`恢复会话：${session.title}`}
                                disabled={sessionBusy || archiveBusy}
                                onClick={() => void changeSessionArchive(session.id, false)}
                            >
                                恢复
                            </Button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

/** 保持 Drawer 在原条件下挂载和销毁，内容组件类型在模块顶层稳定定义。 */
export function SessionArchiveDrawer(
    props: ArchiveContentProps & {
        archiveOpen: boolean;
        setArchiveOpen: (open: boolean) => void;
    },
) {
    const { archiveOpen, setArchiveOpen } = props;
    return (
        <Drawer
            title="我的归档会话"
            closable={{ placement: "end" }}
            placement="right"
            size="min(420px, 100%)"
            open={archiveOpen}
            onClose={() => setArchiveOpen(false)}
            zIndex={ASSISTANT_OVERLAY_Z_INDEX}
            destroyOnHidden
        >
            <SessionArchiveContent {...props} />
        </Drawer>
    );
}
