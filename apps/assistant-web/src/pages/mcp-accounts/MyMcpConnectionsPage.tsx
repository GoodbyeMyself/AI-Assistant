/** 本人业务票证管理：仅操作当前平台账号的凭据，不提供连接发现或审批。 */

import { ApiOutlined } from "@ant-design/icons";
import { OperationFeedback } from "@assistant/assistant-ui";
import { useEffect, useState } from "react";
import { Button, Empty, Skeleton, Tag } from "antd";
import { accountRequest } from "../accounts/api.js";
import { McpPersonalCredentialModal } from "./McpPersonalCredentialModal.js";
import "./mcp-accounts.css";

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
    const [items, setItems] = useState<CredentialTarget[]>();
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
        <section className="mcp-personal-page" aria-labelledby="mcp-personal-heading">
            <header className="mcp-personal-heading">
                <h1 id="mcp-personal-heading">我的业务票证</h1>
                <p>票证仅供本人调用业务工具。连接与审批由平台管理员管理。</p>
            </header>
            {error && <OperationFeedback content={error} />}
            {items === undefined && !error && (
                <div className="mcp-personal-empty" role="status" aria-label="正在加载业务票证">
                    <Skeleton active paragraph={{ rows: 2 }} />
                </div>
            )}
            {items?.length === 0 && (
                <div className="mcp-personal-empty">
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无平台连接" />
                </div>
            )}
            {items && items.length > 0 && (
                <ul className="mcp-personal-list">
                    {items.map((item) => (
                        <li key={item.serverId} className="mcp-personal-card">
                            <div className="mcp-personal-connection">
                                <span className="mcp-access-symbol" aria-hidden="true">
                                    <ApiOutlined />
                                </span>
                                <h2>{item.name}</h2>
                            </div>
                            <div className="mcp-personal-details">
                                <dl className="mcp-personal-metadata">
                                    <div>
                                        <dt>票证状态</dt>
                                        <dd>
                                            <Tag>{labels[item.status] ?? item.status}</Tag>
                                            {item.authorizationSource === "host" && (
                                                <Tag color="blue">宿主自动接续</Tag>
                                            )}
                                        </dd>
                                    </div>
                                    {item.expiresAt && (
                                        <div>
                                            <dt>保留至</dt>
                                            <dd>
                                                <time dateTime={item.expiresAt}>
                                                    {new Date(item.expiresAt).toLocaleString()}
                                                </time>
                                            </dd>
                                        </div>
                                    )}
                                </dl>
                                {(item.canBind || item.hasBinding) && (
                                    <div className="mcp-personal-actions">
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
                                                type="text"
                                                danger
                                                loading={working === item.serverId}
                                                disabled={!!working}
                                                onClick={() => revoke(item)}
                                            >
                                                撤销本人票证
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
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
        </section>
    );
}
