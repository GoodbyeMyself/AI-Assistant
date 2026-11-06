/** 普通用户「我的 MCP 连接」与管理员个人 MCP 工作区的 Tab 容器。 */

import { useAppOutletContext } from "../../layout/outlet-context.js";
import { PersonalMcpManager } from "../mcp/McpPage.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
    ApiOutlined,
    KeyOutlined,
    LoginOutlined,
    SafetyCertificateOutlined,
} from "@ant-design/icons";
import { PageContainer } from "@ant-design/pro-components";
import {
    Alert,
    Button,
    Empty,
    Descriptions,
    Form,
    Input,
    Modal,
    Popconfirm,
    Radio,
    Space,
    Tag,
    Tooltip,
    Tabs,
    Typography,
} from "antd";
import { accountRequest } from "../accounts/api.js";
import { RefreshButton } from "../../components/RefreshButton.js";
import { McpProviderModal } from "./McpProviderModal.js";
import "./mcp-accounts.css";

export interface MyMcpConnection {
    serverId: string;
    name: string;
    enabled: boolean;
    authentication: string;
    canBind: boolean;
    loginUrl?: string;
    status:
        | "disabled"
        | "service"
        | "bound"
        | "expired"
        | "unbound"
        | "removed"
        | "configuration-required"
        | "reauthorize";
    accountName?: string;
    authorizationSource?: "host";
    expiresAt?: string;
    hasBinding: boolean;
}
const labels = {
    disabled: "连接已停用",
    service: "服务授权",
    bound: "已授权",
    expired: "授权已过期",
    unbound: "未授权",
    removed: "连接已移除",
    "configuration-required": "业务认证配置待检查",
    reauthorize: "目标已变更，需重新授权",
};

export function MyMcpConnectionsPage({ isAdmin }: { isAdmin: boolean }) {
    const { transport } = useAppOutletContext();
    const personalTransport = useMemo(() => transport.forPersonalMcp(), [transport]);
    const [tab, setTab] = useState("personal");
    const [rows, setRows] = useState<MyMcpConnection[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [selected, setSelected] = useState<MyMcpConnection>();
    const [provider, setProvider] = useState<MyMcpConnection>();
    const [mode, setMode] = useState<"session" | "token">("session");
    const [form] = Form.useForm<{ token?: string }>();
    const load = useCallback(async () => {
        setBusy(true);
        setError(undefined);
        try {
            setRows((await accountRequest<{ items: MyMcpConnection[] }>("mcp-connections")).items);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "连接列表加载失败。");
        } finally {
            setBusy(false);
        }
    }, []);
    // 进入页时加载当前用户可绑定的 MCP 连接列表。
    useEffect(() => {
        void load();
    }, [load]);
    return (
        <PageContainer
            header={{
                title: "MCP 连接",
                subTitle: "配置自定义服务，管理平台服务的访问授权",
                extra: isAdmin ? <Link to="/mcp">管理 MCP 服务</Link> : undefined,
            }}
        >
            {error && <Alert type="error" showIcon title={error} />}
            <Tabs
                activeKey={tab}
                onChange={setTab}
                tabBarExtraContent={
                    tab === "platform" ? (
                        <RefreshButton
                            label="刷新业务服务授权"
                            loading={busy}
                            onClick={() => void load()}
                        />
                    ) : undefined
                }
                items={[
                    { key: "personal", label: "自定义服务" },
                    { key: "platform", label: "平台服务" },
                ]}
            />
            {tab === "personal" ? (
                <PersonalMcpManager transport={personalTransport} />
            ) : (
                <div className="mcp-authorization-panels">
                    <div className="mcp-business-services">
                        {!rows.length ? (
                            <Empty description="暂无可授权的业务服务，请联系管理员配置 MCP 连接。" />
                        ) : (
                            <div className="mcp-accounts-list">
                                {rows.map((row) => (
                                    <section
                                        className="mcp-account-row"
                                        key={row.serverId}
                                        aria-label={row.name}
                                    >
                                        <div className="mcp-account-copy">
                                            <Space wrap size={8}>
                                                <Typography.Text strong>{row.name}</Typography.Text>
                                                <Tag
                                                    color={
                                                        row.status === "bound" ||
                                                        row.status === "service"
                                                            ? "blue"
                                                            : row.status === "expired"
                                                              ? "orange"
                                                              : "default"
                                                    }
                                                >
                                                    {row.status === "bound" &&
                                                    row.authorizationSource === "host"
                                                        ? "已授权 · 来自业务系统"
                                                        : row.status === "service" &&
                                                            row.authentication === "none"
                                                          ? "无需认证"
                                                          : labels[row.status]}
                                                </Tag>
                                            </Space>
                                            <Descriptions
                                                size="small"
                                                column={{ xs: 1, sm: 2, lg: 3 }}
                                                layout="vertical"
                                                colon={false}
                                                className="mcp-authorization-details"
                                                items={[
                                                    {
                                                        key: "account",
                                                        label: "授权账号",
                                                        children:
                                                            row.accountName ??
                                                            (row.status === "service"
                                                                ? row.authentication === "none"
                                                                    ? "无需业务账号"
                                                                    : "使用服务凭证"
                                                                : row.hasBinding
                                                                  ? "未提供账号名称"
                                                                  : "尚未授权"),
                                                    },
                                                    {
                                                        key: "source",
                                                        label: "授权方式",
                                                        children:
                                                            row.authorizationSource === "host"
                                                                ? "从业务系统助手获取"
                                                                : row.status === "service"
                                                                  ? row.authentication === "none"
                                                                      ? "无需认证"
                                                                      : "管理员配置"
                                                                  : "个人账号授权",
                                                    },
                                                    ...(row.expiresAt
                                                        ? [
                                                              {
                                                                  key: "expires",
                                                                  label: "有效期至",
                                                                  children: new Date(
                                                                      row.expiresAt,
                                                                  ).toLocaleString("zh-CN", {
                                                                      hour12: false,
                                                                  }),
                                                              },
                                                          ]
                                                        : []),
                                                ]}
                                            />
                                            <Typography.Text type="secondary">
                                                {row.status === "expired" &&
                                                row.authorizationSource === "host"
                                                    ? "授权已过期，请回到原业务系统，从助手入口重新打开此页面。"
                                                    : row.authorizationSource === "host"
                                                      ? "授权失效后，请从原业务系统的助手入口重新打开。"
                                                      : row.status === "service"
                                                        ? "此服务无需再绑定个人账号。"
                                                        : !row.canBind &&
                                                            row.authentication === "current-user" &&
                                                            row.status !== "removed"
                                                          ? "此服务尚未配置账号授权方式，请联系管理员。"
                                                          : !row.enabled && isAdmin
                                                            ? "可先绑定本人业务票证用于发现与审批；连接启用前不能用于聊天。票证不与其他用户共享。"
                                                            : "授权仅供本人访问此服务，业务数据权限仍由对应系统校验。"}
                                            </Typography.Text>
                                        </div>
                                        <Space wrap className="mcp-account-actions">
                                            {isAdmin &&
                                                row.authentication === "current-user" &&
                                                row.status !== "removed" && (
                                                    <Button
                                                        size="small"
                                                        disabled={busy}
                                                        onClick={() => setProvider(row)}
                                                    >
                                                        业务认证设置
                                                    </Button>
                                                )}
                                            {row.loginUrl && (
                                                <Button
                                                    size="small"
                                                    href={row.loginUrl}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                >
                                                    登录业务系统
                                                </Button>
                                            )}
                                            {row.authentication === "current-user" &&
                                                row.status !== "removed" && (
                                                    <Tooltip
                                                        title={
                                                            !row.canBind
                                                                ? "请联系管理员配置业务身份验证方式。"
                                                                : undefined
                                                        }
                                                    >
                                                        <span>
                                                            <Button
                                                                size="small"
                                                                type={
                                                                    row.status === "bound"
                                                                        ? "default"
                                                                        : "primary"
                                                                }
                                                                disabled={
                                                                    busy ||
                                                                    (!row.enabled && !isAdmin) ||
                                                                    !row.canBind
                                                                }
                                                                onClick={() => {
                                                                    setError(undefined);
                                                                    setSelected(row);
                                                                    setMode("session");
                                                                    form.resetFields();
                                                                }}
                                                            >
                                                                {row.status === "bound"
                                                                    ? "更换授权账号"
                                                                    : "授权访问"}
                                                            </Button>
                                                        </span>
                                                    </Tooltip>
                                                )}
                                            {row.hasBinding && (
                                                <Popconfirm
                                                    title="断开后将阻止后续工具调用，已发出的业务请求无法撤回。"
                                                    onConfirm={() => {
                                                        void (async () => {
                                                            setBusy(true);
                                                            setError(undefined);
                                                            try {
                                                                await accountRequest(
                                                                    `mcp-connections/${row.serverId}`,
                                                                    {
                                                                        method: "DELETE",
                                                                    },
                                                                );
                                                                await load();
                                                            } catch (reason) {
                                                                setError(
                                                                    reason instanceof Error
                                                                        ? reason.message
                                                                        : "断开失败。",
                                                                );
                                                            } finally {
                                                                setBusy(false);
                                                            }
                                                        })();
                                                    }}
                                                >
                                                    <Button size="small" danger disabled={busy}>
                                                        撤销授权
                                                    </Button>
                                                </Popconfirm>
                                            )}
                                        </Space>
                                    </section>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}
            <Modal
                className="mcp-access-modal"
                centered
                width={520}
                title={
                    <div className="mcp-access-heading">
                        <span className="mcp-access-symbol">
                            <ApiOutlined />
                        </span>
                        <div>
                            <span className="mcp-access-title">授权访问</span>
                            <span className="mcp-access-subtitle">
                                连接业务账号，让助手访问此服务
                            </span>
                        </div>
                    </div>
                }
                open={Boolean(selected)}
                okText="确认授权"
                cancelText="取消"
                maskClosable={!busy}
                closable={!busy}
                keyboard={!busy}
                cancelButtonProps={{ disabled: busy }}
                confirmLoading={busy}
                onOk={() => form.submit()}
                onCancel={() => {
                    if (!busy) {
                        setSelected(undefined);
                        form.resetFields();
                    }
                }}
                destroyOnHidden
            >
                <div className="mcp-access-target">
                    <span>授权服务</span>
                    <strong>{selected?.name}</strong>
                </div>
                {error && <Alert type="error" showIcon title={error} />}
                <div className="mcp-access-label">选择授权方式</div>
                <Radio.Group
                    className="mcp-access-methods"
                    disabled={busy}
                    value={mode}
                    onChange={(event) => {
                        setMode(event.target.value as "session" | "token");
                        setError(undefined);
                    }}
                >
                    <Radio value="session">
                        <span className="mcp-access-method">
                            <LoginOutlined />
                            <span>
                                <strong>使用当前登录</strong>
                                <small>通过浏览器中的业务登录状态授权</small>
                            </span>
                        </span>
                    </Radio>
                    <Radio value="token">
                        <span className="mcp-access-method">
                            <KeyOutlined />
                            <span>
                                <strong>使用访问令牌</strong>
                                <small>手动填写业务系统签发的 Token</small>
                            </span>
                        </span>
                    </Radio>
                </Radio.Group>
                <Form
                    form={form}
                    layout="vertical"
                    preserve={false}
                    onFinish={(values) => {
                        if (!selected) return;
                        setBusy(true);
                        setError(undefined);
                        const payload =
                            mode === "session" ? { mode } : { mode, token: values.token };
                        void accountRequest(`mcp-connections/${selected.serverId}`, {
                            method: "POST",
                            body: JSON.stringify(payload),
                        })
                            .then(async () => {
                                form.resetFields();
                                setSelected(undefined);
                                await load();
                            })
                            .catch((reason: unknown) => {
                                setError(reason instanceof Error ? reason.message : "绑定失败。");
                                form.setFieldValue("token", "");
                            })
                            .finally(() => setBusy(false));
                    }}
                >
                    {mode === "session" ? (
                        <Typography.Paragraph className="mcp-binding-note" type="secondary">
                            请先登录对应业务系统。若业务系统不在当前站点，或无法识别登录状态，请选择“使用访问令牌”。
                        </Typography.Paragraph>
                    ) : (
                        <Form.Item
                            name="token"
                            className="mcp-access-token"
                            label="访问令牌"
                            extra="使用业务系统签发的令牌；加密保存，不回显。"
                            rules={[{ required: true, message: "请输入业务访问令牌" }]}
                        >
                            <Input.Password
                                autoComplete="off"
                                disabled={busy}
                                maxLength={8192}
                                placeholder="粘贴此业务系统的访问令牌"
                            />
                        </Form.Item>
                    )}
                </Form>
                <div className="mcp-access-security">
                    <SafetyCertificateOutlined />
                    <span>仅授权当前服务，访问范围由业务系统校验。</span>
                </div>
            </Modal>
            <McpProviderModal
                connection={provider}
                onClose={() => setProvider(undefined)}
                onSaved={() => {
                    setProvider(undefined);
                    void load();
                }}
            />
        </PageContainer>
    );
}
