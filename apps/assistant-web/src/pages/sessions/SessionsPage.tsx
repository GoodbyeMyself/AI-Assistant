import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { TABLE_PAGINATION } from "../../config/pagination.js";
import { Link } from "react-router-dom";
import { type AssistantApiTransport, type SessionDto } from "@assistant/assistant-transport";
import { SessionActionDialog, type SessionAction } from "@assistant/assistant-ui";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { Alert, Button, Space } from "antd";
import { useEffect, useState } from "react";

export function SessionsPage({ transport }: { transport: AssistantApiTransport }) {
  const [sessions, setSessions] = useState<SessionDto[]>([]);
  const [sessionAction, setSessionAction] = useState<SessionAction>();
  const [error, setError] = useState<string>();
  const load = () =>
    void transport
      .listSessions()
      .then((result) => setSessions(result.items))
      .catch(() => setError("无法加载会话，请稍后重试。"));
  useEffect(load, [transport]);

  return (
    <PageContainer
      header={{
        title: "会话管理",
        subTitle: "会话始终按当前身份和租户隔离。",
      }}
    >
      <main id="main-content">
        {error !== undefined && <Alert type="error" showIcon title={error} />}
        <ProCard>
          <Table
            rowKey="id"
            dataSource={sessions}
            pagination={TABLE_PAGINATION}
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
                render: (_, row) => (
                  <Space>
                    <Link to={`/run-traces?sessionId=${encodeURIComponent(row.id)}`}>运行记录</Link>
                    <Button onClick={() => setSessionAction({ type: "rename", session: row })}>
                      重命名
                    </Button>
                    <Button
                      onClick={() =>
                        void transport
                          .updateSession(row.id, { archived: row.status !== "archived" })
                          .then(load)
                      }
                    >
                      {row.status === "archived" ? "恢复" : "归档"}
                    </Button>
                    <Button
                      danger
                      onClick={() => setSessionAction({ type: "delete", session: row })}
                    >
                      删除
                    </Button>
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
              setSessions((current) => current.filter((session) => session.id !== id));
            }}
          />
        )}
      </main>
    </PageContainer>
  );
}
