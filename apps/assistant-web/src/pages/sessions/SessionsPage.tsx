/** 当前用户会话列表：搜索、归档/恢复/删除，并跳转运行追踪。 */

import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { TABLE_PAGINATION } from "../../config/pagination.js";
import { useNavigate } from "react-router-dom";
import {
    DeleteOutlined,
    EditOutlined,
    HistoryOutlined,
    InboxOutlined,
    RollbackOutlined,
} from "@ant-design/icons";
import { type AssistantApiTransport, type SessionDto } from "@assistant/assistant-transport";
import { SessionActionDialog, type SessionAction } from "@assistant/assistant-ui";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { Alert, Button, Input, Space, Tooltip } from "antd";
import { useEffect, useState } from "react";

export function SessionsPage({ transport }: { transport: AssistantApiTransport }) {
    const navigate = useNavigate();
    const [sessions, setSessions] = useState<SessionDto[]>([]);
    const [sessionAction, setSessionAction] = useState<SessionAction>();
    const [error, setError] = useState<string>();
    const [searchText, setSearchText] = useState("");
    const [keyword, setKeyword] = useState("");
    const [page, setPage] = useState(1);

    /** transport 就绪或切换身份后重新拉取会话列表。 */
    const load = () =>
        void transport
            .listSessions()
            .then((result) => setSessions(result.items))
            .catch(() => setError("无法加载会话，请稍后重试。"));
    useEffect(load, [transport]);
    const filteredSessions = sessions.filter((session) =>
        session.title.toLocaleLowerCase().includes(keyword.toLocaleLowerCase()),
    );

    return (
        <PageContainer
            header={{
                title: "会话管理",
                subTitle: "会话始终按当前身份和租户隔离。",
            }}
        >
            <main id="main-content">
                {error !== undefined && <Alert type="error" showIcon title={error} />}
                <ProCard
                    title={
                        <Input.Search
                            aria-label="按会话名称关键词搜索"
                            placeholder="输入会话关键词"
                            style={{ width: 360, maxWidth: "100%" }}
                            value={searchText}
                            allowClear
                            onChange={(event) => {
                                setSearchText(event.target.value);
                                if (!event.target.value) {
                                    setKeyword("");
                                    setPage(1);
                                }
                            }}
                            onSearch={(value) => {
                                setKeyword(value.trim());
                                setPage(1);
                            }}
                        />
                    }
                >
                    <Table
                        rowKey="id"
                        dataSource={filteredSessions}
                        locale={{ emptyText: keyword ? "没有匹配的会话" : "暂无会话" }}
                        pagination={{ ...TABLE_PAGINATION, current: page, onChange: setPage }}
                        columns={[
                            { title: "名称", dataIndex: "title" },
                            { title: "状态", dataIndex: "status" },
                            {
                                title: "创建时间",
                                dataIndex: "createdAt",
                                render: (value) => new Date(String(value)).toLocaleString(),
                            },
                            {
                                title: "操作",
                                width: 176,
                                align: "center",
                                render: (_, row) => (
                                    <Space size={4}>
                                        <Tooltip title="运行记录">
                                            <Button
                                                type="text"
                                                icon={<HistoryOutlined />}
                                                aria-label={`查看 ${row.title} 的运行记录`}
                                                onClick={() =>
                                                    void navigate(
                                                        `/run-traces?sessionId=${encodeURIComponent(row.id)}`,
                                                    )
                                                }
                                            />
                                        </Tooltip>
                                        <Tooltip title="重命名">
                                            <Button
                                                type="text"
                                                icon={<EditOutlined />}
                                                aria-label={`重命名 ${row.title}`}
                                                onClick={() =>
                                                    setSessionAction({
                                                        type: "rename",
                                                        session: row,
                                                    })
                                                }
                                            />
                                        </Tooltip>
                                        <Tooltip
                                            title={row.status === "archived" ? "恢复" : "归档"}
                                        >
                                            <Button
                                                type="text"
                                                icon={
                                                    row.status === "archived" ? (
                                                        <RollbackOutlined />
                                                    ) : (
                                                        <InboxOutlined />
                                                    )
                                                }
                                                aria-label={`${row.status === "archived" ? "恢复" : "归档"} ${row.title}`}
                                                onClick={() =>
                                                    void transport
                                                        .updateSession(row.id, {
                                                            archived: row.status !== "archived",
                                                        })
                                                        .then(load)
                                                        .catch(() =>
                                                            setError(
                                                                "会话状态更新失败，请稍后重试。",
                                                            ),
                                                        )
                                                }
                                            />
                                        </Tooltip>
                                        <Tooltip title="删除">
                                            <Button
                                                type="text"
                                                danger
                                                icon={<DeleteOutlined />}
                                                aria-label={`删除 ${row.title}`}
                                                onClick={() =>
                                                    setSessionAction({
                                                        type: "delete",
                                                        session: row,
                                                    })
                                                }
                                            />
                                        </Tooltip>
                                    </Space>
                                ),
                            },
                        ]}
                    />
                </ProCard>
                {sessionAction !== undefined && (
                    <SessionActionDialog
                        key={`${sessionAction.type}:${sessionAction.session.id}`}
                        action={sessionAction}
                        onClose={() => setSessionAction(undefined)}
                        onRename={async (id, title) => {
                            const updated = await transport.updateSession(id, { title });
                            setSessions((current) =>
                                current.map((session) => (session.id === id ? updated : session)),
                            );
                        }}
                        onDelete={async (id) => {
                            await transport.deleteSession(id);
                            setSessions((current) =>
                                current.filter((session) => session.id !== id),
                            );
                        }}
                    />
                )}
            </main>
        </PageContainer>
    );
}
