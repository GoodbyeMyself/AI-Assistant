/** 展示宿主 SSO 关联身份；启用 hostHandoff 时才加载，解除关联会清会话。 */

import { OperationFeedback } from "@assistant/assistant-ui";
import { useEffect, useState } from "react";
import { Button, Popconfirm, Descriptions, Tag, Typography } from "antd";
import { ProCard } from "@ant-design/pro-components";
import { accountRequest, sessionExpiredEvent } from "./api.js";

export function HostIdentityCard() {
    const [enabled, setEnabled] = useState(false);
    const [items, setItems] = useState<
        { sourceName: string; displayName: string; canUnlink: boolean }[]
    >([]);
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        let active = true;
        // 先读 config 是否开启交接，再拉 host-identity，避免未启用时多余请求。
        void accountRequest<{ hostHandoff?: boolean }>("config")
            .then(async (config) => {
                if (!active || !config.hostHandoff) return;
                setEnabled(true);
                const result = await accountRequest<{
                    items: { sourceName: string; displayName: string; canUnlink: boolean }[];
                }>("host-identity");
                if (active) setItems(result.items);
            })
            .catch((reason: unknown) => {
                if (active)
                    setError(reason instanceof Error ? reason.message : "宿主关联加载失败。");
            });
        return () => {
            active = false;
        };
    }, []);
    if (!enabled && !error) return null;
    return (
        <ProCard title="业务系统登录" className="mcp-host-identity">
            {error && <OperationFeedback content={error} />}
            <Typography.Paragraph type="secondary">
                查看你从哪个业务系统、以哪个账号进入助手。这里管理登录身份，下方管理助手访问业务服务的授权。
            </Typography.Paragraph>
            {items.length ? (
                items.map((item) => (
                    <div key={item.sourceName} className="mcp-host-identity-row">
                        <div className="mcp-host-identity-copy">
                            <Tag>{item.canUnlink ? "已关联平台账号" : "业务账号直接登录"}</Tag>
                            <Descriptions
                                size="small"
                                column={{ xs: 1, sm: 2 }}
                                colon={false}
                                items={[
                                    {
                                        key: "account",
                                        label: "登录账号",
                                        children: item.displayName,
                                    },
                                    { key: "system", label: "来源系统", children: item.sourceName },
                                ]}
                            />
                        </div>
                        {item.canUnlink ? (
                            <Popconfirm
                                title="解除宿主登录关联？"
                                description="此账号的所有平台会话将退出。下次从宿主进入将使用独立宿主账号，MCP 绑定不会合并。"
                                onConfirm={() => {
                                    setBusy(true);
                                    void accountRequest("host-identity", { method: "DELETE" })
                                        .then(() => {
                                            window.dispatchEvent(new Event(sessionExpiredEvent));
                                        })
                                        .catch((reason: unknown) => {
                                            setError(
                                                reason instanceof Error
                                                    ? reason.message
                                                    : "解除关联失败。",
                                            );
                                        })
                                        .finally(() => setBusy(false));
                                }}
                            >
                                <Button danger loading={busy}>
                                    解除关联
                                </Button>
                            </Popconfirm>
                        ) : (
                            <Typography.Text type="secondary" className="mcp-host-identity-hint">
                                无需单独的平台密码
                            </Typography.Text>
                        )}
                    </div>
                ))
            ) : (
                <Typography.Text>
                    当前未关联业务系统登录身份。如需关联，可保持此账号登录，再从业务系统的助手入口打开独立
                    Web。关联为可选操作，历史数据与 MCP 授权不会自动合并。
                </Typography.Text>
            )}
        </ProCard>
    );
}
