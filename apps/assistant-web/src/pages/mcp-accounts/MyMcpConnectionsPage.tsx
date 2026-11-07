/** 本人业务票证管理：仅操作当前平台账号的凭据，不提供连接发现或审批。 */

import { OperationFeedback } from "@assistant/assistant-ui";
import { useEffect, useState } from "react";
import { Button, Card, Space, Tag, Typography } from "antd";
import { PageContainer } from "@ant-design/pro-components";
import { accountRequest } from "../accounts/api.js";
import { McpPersonalCredentialModal } from "./McpPersonalCredentialModal.js";

interface CredentialTarget {
    serverId: string;
    name: string;
    canBind: boolean;
    hasBinding: boolean;
    status: string;
    authorizationSource?: "host";
    expiresAt?: string;
}

const labels: Record<string, string> = {
    saved: "已保存，调用时校验",
    unbound: "未保存本人票证",
    expired: "平台保留期已过",
    reauthorize: "连接目标变化，请重新保存",
    revoked: "已撤销",
    disabled: "连接已停用",
    removed: "连接已移除",
    service: "使用服务凭据，无需个人票证",
};

/** 请求结果按页面生命周期隔离；已保存的秘密不进入列表响应。 */
export function MyMcpConnectionsPage() {
    const [items, setItems] = useState<CredentialTarget[]>([]);
    const [revision, setRevision] = useState(0);
    const [editing, setEditing] = useState<CredentialTarget>();
    const [error, setError] = useState<string>();
    const [working, setWorking] = useState<string>();
    useEffect(() => {
        let disposed = false;
        void accountRequest<{ items: CredentialTarget[] }>("mcp-connections")
            .then((result) => {
                if (!disposed) {
                    setItems(result.items);
                    setError(undefined);
                }
            })
            .catch((reason: unknown) => {
                if (!disposed)
                    setError(reason instanceof Error ? reason.message : "票证状态加载失败");
            });
        return () => {
            disposed = true;
        };
    }, [revision]);

    /** 仅撤销本人的票证，不改变平台连接和其他人的凭据。 */
    const revoke = (item: CredentialTarget) => {
        setWorking(item.serverId);
        void accountRequest("mcp-connections/" + item.serverId, { method: "DELETE" })
            .then(() => {
                setRevision((value) => value + 1);
                setError(undefined);
            })
            .catch((reason: unknown) =>
                setError(reason instanceof Error ? reason.message : "撤销失败"),
            )
            .finally(() => setWorking(undefined));
    };
    return (
        <PageContainer
            header={{
                title: "我的业务票证",
                subTitle: "仅供本人调用业务工具；连接与审批由平台管理员管理。",
            }}
        >
            <Space orientation="vertical" style={{ width: "100%" }}>
                {error && <OperationFeedback content={error} />}
                {items.length === 0 && (
                    <Typography.Text type="secondary">暂无平台连接。</Typography.Text>
                )}
                {items.map((item) => (
                    <Card key={item.serverId} title={item.name}>
                        <Space wrap>
                            <Tag>{labels[item.status] ?? item.status}</Tag>
                            {item.authorizationSource === "host" && (
                                <Tag color="blue">宿主自动接续</Tag>
                            )}
                            {item.expiresAt && (
                                <Typography.Text type="secondary">
                                    保留至 {new Date(item.expiresAt).toLocaleString()}
                                </Typography.Text>
                            )}
                            {item.canBind && (
                                <Button
                                    type="primary"
                                    disabled={!!working}
                                    onClick={() => setEditing(item)}
                                >
                                    设置本人票证
                                </Button>
                            )}
                            {item.hasBinding && (
                                <Button
                                    danger
                                    loading={working === item.serverId}
                                    disabled={!!working}
                                    onClick={() => revoke(item)}
                                >
                                    撤销本人票证
                                </Button>
                            )}
                        </Space>
                    </Card>
                ))}
            </Space>
            {editing && (
                <McpPersonalCredentialModal
                    key={editing.serverId}
                    connection={editing}
                    onClose={() => setEditing(undefined)}
                    onSaved={() => {
                        setEditing(undefined);
                        setRevision((value) => value + 1);
                    }}
                />
            )}
        </PageContainer>
    );
}
