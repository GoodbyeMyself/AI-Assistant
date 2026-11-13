/** 平台/个人 MCP 连接目录、连接测试与工具/Skill 批准管理页。 */

import { CreateButton } from "../../components/CreateButton.js";
import { FloatingNotice } from "@assistant/assistant-ui";

import { OperationFeedback } from "@assistant/assistant-ui";
import { useOperationMessage } from "../../components/useOperationMessage.js";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { ApiOutlined, InfoCircleOutlined, KeyOutlined, MoreOutlined } from "@ant-design/icons";
import {
    Alert,
    Button,
    Empty,
    Form,
    Input,
    Modal,
    Radio,
    Dropdown,
    List,
    Space,
    Switch,
    Tag,
    Tooltip,
    Typography,
    Tabs,
} from "antd";
import { RefreshButton } from "../../components/RefreshButton.js";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { McpSkillsPanel } from "./McpSkillsPanel.js";
import { McpToolsPanel } from "./McpToolsPanel.js";
import { McpPersonalCredentialModal } from "../mcp-accounts/McpPersonalCredentialModal.js";
import "./mcp.css";
import type {
    McpConfigurationDto,
    McpConnectionDto,
    McpConnectionInput,
} from "@assistant/contracts";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";

const transportKeys = new WeakMap<AssistantApiTransport, number>();
let nextTransportKey = 0;
const authenticationLabels: Record<string, string> = {
    "current-user": "当前用户认证",
    bearer: "服务凭证",
    none: "公开服务",
    "local-delegation": "本地委托",
};

/** 将后端 connection.status 映射为可读 Tag 颜色与文案。 */
function connectionStatus(status: string, errorCode: string | undefined, action: ReactNode) {
    const labels: Record<string, string> = {
        ready: "最近连接正常",
        unavailable: "连接不可用",
        disabled: "已停用",
        disconnected: "尚未连接",
        invalid: "配置异常",
    };
    // 管理凭据缺失属于可修正的部署配置问题，不与网络或协议故障共用同一文案。
    const label =
        errorCode === "MCP_MANAGEMENT_AUTH_REQUIRED"
            ? "缺少管理发现凭据"
            : (labels[status] ?? "未知状态");
    return (
        <Tag
            className="mcp-connection-status"
            color={
                status === "ready"
                    ? "green"
                    : status === "unavailable" || status === "invalid"
                      ? "red"
                      : "default"
            }
        >
            {label}
            {action}
        </Tag>
    );
}

const errorMessage = (error: unknown) =>
    error instanceof AssistantApiError ? error.message : "操作失败，请稍后重试。";

/**
 * transport 或身份切换时递增 key 重挂载管理器，
 * 避免旧连接上的弹窗与 privileged 配置残留。
 */
export function McpPage({
    transport,
    isAdmin,
}: {
    transport: AssistantApiTransport;
    isAdmin: boolean;
}) {
    if (!transportKeys.has(transport)) transportKeys.set(transport, ++nextTransportKey);
    return (
        <PageContainer
            {...(isAdmin ? { className: "mcp-management-page" } : {})}
            header={{
                title: "MCP 管理",
                subTitle: "按 MCP 管理连接，分别审核工具与 Skills。批准后新请求自动使用。",
            }}
        >
            {!isAdmin ? (
                <FloatingNotice type="info" showIcon title="需要平台管理员权限" />
            ) : (
                <McpManager key={transportKeys.get(transport)} transport={transport} />
            )}
        </PageContainer>
    );
}

/** 连接 CRUD、测试与工具/Skill 标签页的主面板。 */
function McpManager({ transport }: { transport: AssistantApiTransport }) {
    const [configuration, setConfiguration] = useState<McpConfigurationDto>();
    const [error, setError] = useState<string>();
    const [setNotice, noticeContext] = useOperationMessage();
    const [working, setWorking] = useState<string>();
    const [revision, setRevision] = useState(0);
    const [editor, setEditor] = useState<{ row?: McpConnectionDto }>();
    const [credential, setCredential] = useState<McpConnectionDto>();
    const [replacingToken, setReplacingToken] = useState(false);
    const [activeServer, setActiveServer] = useState<string>();
    const [connectionTab, setConnectionTab] = useState("tools");
    const [toolCount, setToolCount] = useState<{ scope: string; count?: string }>();
    const [skillCount, setSkillCount] = useState<{ scope: string; count?: string }>();
    const [form] = Form.useForm<Omit<McpConnectionInput, "revision">>();
    const authProfile = Form.useWatch("authProfileId", form);
    const endpoint = Form.useWatch("endpoint", form);
    const endpointUrl = URL.canParse(endpoint ?? "") ? new URL(endpoint) : undefined;
    const authenticationOptions = (configuration?.authProfiles ?? []).flatMap((profile) => {
        const generic = profile.id === "public" || profile.id === "access-token";
        const managed = profile.id === "managed-current-user";
        if (!generic && !managed) return [];
        return [
            {
                value: profile.id,
                label: profile.label,
                disabled: generic && !!endpointUrl && endpointUrl.protocol !== "https:",
            },
        ];
    });
    const savedToken = Boolean(
        editor?.row?.tokenConfigured &&
        endpoint === editor.row.endpoint &&
        authProfile === editor.row.authProfileId,
    );
    const savedDiscoveryToken = Boolean(
        editor?.row?.discoveryTokenConfigured &&
        endpoint === editor.row.endpoint &&
        authProfile === editor.row.authProfileId,
    );
    const [modal, modalContext] = Modal.useModal();
    useEffect(() => {
        let disposed = false;

        transport
            .getMcpConfiguration()
            .then((value) => {
                if (!disposed) {
                    // 并发刷新时只接受 revision 不低于本地的配置，避免回退。
                    setConfiguration((previous) =>
                        !previous || value.revision >= previous.revision ? value : previous,
                    );
                    setError(undefined);
                }
            })
            .catch((failure) => {
                if (!disposed) setError(errorMessage(failure));
            });
        return () => {
            disposed = true;
        };
    }, [transport, revision]);

    /** 带 revision 乐观锁的写操作；失败时保留原 configuration。 */
    const update = async (
        key: string,
        operation: () => Promise<McpConfigurationDto>,
        message: string,
    ) => {
        setWorking(key);
        setError(undefined);
        setNotice(undefined);
        try {
            const value = await operation();
            setConfiguration((previous) =>
                !previous || value.revision >= previous.revision ? value : previous,
            );
            setNotice(message);
            return true;
        } catch (failure) {
            setError(errorMessage(failure));
            return false;
        } finally {
            setWorking(undefined);
        }
    };

    /** 打开连接编辑弹窗；新建时默认 public 认证配置。 */
    const edit = (row?: McpConnectionDto) => {
        const profileByAuthentication: Partial<Record<string, string>> = {
            none: "public",
            bearer: "access-token",
            "current-user": "managed-current-user",
        };
        const profileId = row ? profileByAuthentication[row.authentication] : "public";
        setReplacingToken(false);
        form.resetFields();
        form.setFieldsValue(
            row
                ? {
                      serverId: row.serverId,
                      name: row.name,
                      endpoint: row.endpoint,
                      ...(profileId ? { authProfileId: profileId } : {}),
                  }
                : { authProfileId: "public" },
        );
        setError(undefined);
        setEditor(row ? { row } : {});
    };

    /** 测试连通性与工具发现；结束后仍拉最新配置以反映 status 变化。 */
    const test = async (row: McpConnectionDto) => {
        if (!configuration) return;
        setWorking(`test:${row.serverId}`);
        setError(undefined);
        setNotice(undefined);
        try {
            const result = await transport.testMcpConnection(row.serverId, configuration.revision);
            setNotice(
                `“${row.name}”连接测试通过，发现 ${result.tools.length} 个工具。未修改任何批准。`,
            );
        } catch (failure) {
            setError(errorMessage(failure));
        } finally {
            try {
                const current = await transport.getMcpConfiguration();
                setConfiguration((previous) =>
                    !previous || current.revision >= previous.revision ? current : previous,
                );
            } catch {
                // 保留测试原始结果；读取配置失败不覆盖测试错误。
            }
            setWorking(undefined);
        }
    };

    /** 启用/停用/删除前二次确认，写操作走 revision 校验。 */
    const connectionAction = (row: McpConnectionDto, action: "state" | "remove") => {
        if (!configuration || working) return;
        const remove = action === "remove";
        const currentRevision = configuration.revision;
        modal.confirm({
            title: remove
                ? `删除连接“${row.name}”？`
                : `${row.enabled ? "停用" : "启用"}连接“${row.name}”？`,
            content: remove
                ? "仅删除平台接入配置及批准，不删除 MCP 服务或业务数据。"
                : "新请求使用变更后的配置，旧审批可能需要重新发起。",
            okText: remove ? "删除连接" : "确定",
            cancelText: "取消",
            okButtonProps: { danger: remove },
            onOk: async () => {
                const ok = await update(
                    `${action}:${row.serverId}`,
                    () =>
                        remove
                            ? transport.removeMcpConnection(row.serverId, currentRevision)
                            : transport.setMcpConnectionEnabled(
                                  row.serverId,
                                  currentRevision,
                                  !row.enabled,
                              ),
                    remove ? "连接已删除。" : row.enabled ? "连接已停用。" : "连接已启用。",
                );
                if (!ok) throw new Error("Connection update was not committed.");
            },
        });
    };
    const connection =
        configuration?.connections.find((row) => row.serverId === activeServer) ??
        configuration?.connections[0];
    const discoveryScope = JSON.stringify([
        connection?.serverId,
        configuration?.revision,
        revision,
    ]);
    const refreshConfigurationAction = useMemo(
        () => (
            <RefreshButton
                label="刷新配置"
                onClick={() => {
                    setError(undefined);
                    setRevision((n) => n + 1);
                }}
            />
        ),
        [],
    );
    return (
        <main id="main-content" className="assistant-web-runtime-sections mcp-management-main">
            {modalContext}
            {noticeContext}
            {error && (
                <OperationFeedback
                    content={error}
                    action={!editor ? refreshConfigurationAction : undefined}
                />
            )}

            {configuration?.persistence === "memory" && (
                <FloatingNotice
                    type="warning"
                    showIcon
                    title="当前为临时开发存储，重启后不保留修改。生产部署请配置平台数据库。"
                />
            )}
            <div className="mcp-management-layout">
                <ProCard className="mcp-directory">
                    <CreateButton
                        block
                        disabled={!configuration || !!working}
                        onClick={() => edit()}
                        style={{ marginBottom: 16 }}
                    >
                        新增连接
                    </CreateButton>
                    {configuration?.connections.length ? (
                        <div
                            className="mcp-directory-scroll"
                            role="region"
                            aria-label="MCP 服务列表"
                            tabIndex={0}
                        >
                            <List
                                className="mcp-connection-list"
                                split={false}
                                dataSource={configuration.connections}
                                renderItem={(row) => (
                                    <List.Item
                                        key={row.serverId}
                                        className={
                                            row.serverId === connection?.serverId
                                                ? "mcp-list-row is-selected"
                                                : "mcp-list-row"
                                        }
                                    >
                                        <Button
                                            type="text"
                                            className="mcp-connection-item"
                                            title={row.name}
                                            aria-pressed={row.serverId === connection?.serverId}
                                            disabled={!!working}
                                            onClick={() => {
                                                setActiveServer(row.serverId);
                                                setError(undefined);
                                                setNotice(undefined);
                                            }}
                                        >
                                            <span className="mcp-directory-icon" aria-hidden="true">
                                                <ApiOutlined />
                                            </span>
                                            <span className="mcp-directory-entry">
                                                <span className="mcp-connection-name">
                                                    {row.name}
                                                </span>
                                                <span
                                                    className="mcp-directory-status"
                                                    data-enabled={row.enabled}
                                                >
                                                    {row.enabled ? "已启用" : "已停用"}
                                                </span>
                                            </span>
                                        </Button>
                                        <Dropdown
                                            trigger={["click"]}
                                            disabled={!!working}
                                            menu={{
                                                items: [
                                                    {
                                                        key: "edit",
                                                        label: "编辑连接",
                                                    },
                                                    { type: "divider" },
                                                    {
                                                        key: "remove",
                                                        label: "删除连接",
                                                        danger: true,
                                                    },
                                                ],
                                                onClick: ({ key }) => {
                                                    if (key === "edit") edit(row);
                                                    if (key === "remove")
                                                        connectionAction(row, "remove");
                                                },
                                            }}
                                        >
                                            <Button
                                                type="text"
                                                icon={<MoreOutlined />}
                                                aria-label={`更多操作 ${row.name}`}
                                                disabled={!!working}
                                            />
                                        </Dropdown>
                                    </List.Item>
                                )}
                            />
                        </div>
                    ) : (
                        <Empty description={configuration ? "暂无 MCP 连接" : "正在读取配置"} />
                    )}
                </ProCard>
                <ProCard className="mcp-content-card">
                    {connection && configuration ? (
                        <>
                            <div className="mcp-connection-heading">
                                <div className="mcp-connection-identity">
                                    <div className="mcp-connection-title-row">
                                        <Typography.Title level={4} style={{ margin: 0 }}>
                                            {connection.name}
                                        </Typography.Title>
                                        {connection.name !== connection.serverId && (
                                            <Tag>{connection.serverId}</Tag>
                                        )}
                                        {connectionStatus(
                                            connection.status,
                                            connection.errorCode,
                                            <Tooltip title="连接测试">
                                                <span>
                                                    <Button
                                                        type="text"
                                                        size="small"
                                                        className="mcp-connection-test"
                                                        aria-label="连接测试"
                                                        icon={<ApiOutlined />}
                                                        loading={
                                                            working ===
                                                            `test:${connection.serverId}`
                                                        }
                                                        disabled={!!working}
                                                        onClick={() => void test(connection)}
                                                    />
                                                </span>
                                            </Tooltip>,
                                        )}
                                    </div>
                                    <div className="mcp-connection-metadata">
                                        <Typography.Text
                                            type="secondary"
                                            className="mcp-connection-endpoint"
                                        >
                                            {connection.endpoint}
                                        </Typography.Text>
                                        <Typography.Text type="secondary">
                                            {authenticationLabels[connection.authentication] ??
                                                connection.authentication}
                                        </Typography.Text>
                                    </div>
                                </div>
                                <Space wrap className="mcp-connection-actions">
                                    <Space size={8} className="mcp-connection-toggle">
                                        <Switch
                                            className="mcp-connection-switch"
                                            aria-label={`启停连接 ${connection.name}`}
                                            checked={connection.enabled}
                                            loading={working === `state:${connection.serverId}`}
                                            disabled={
                                                !!working ||
                                                (!connection.enabled &&
                                                    !connection.approvals.length &&
                                                    !connection.skillApproval)
                                            }
                                            onChange={() => connectionAction(connection, "state")}
                                        />
                                        <Typography.Text type="secondary">
                                            {connection.enabled ? "已启用" : "已停用"}
                                        </Typography.Text>
                                    </Space>
                                    {connection.authentication === "current-user" && (
                                        <Button
                                            icon={<KeyOutlined />}
                                            disabled={!!working}
                                            onClick={() => setCredential(connection)}
                                        >
                                            设置业务票证
                                        </Button>
                                    )}
                                </Space>
                            </div>
                            <Tabs
                                className="mcp-management-tabs"
                                key={connection.serverId}
                                activeKey={connectionTab}
                                onChange={setConnectionTab}
                                items={[
                                    {
                                        key: "tools",
                                        label: `工具 · ${(toolCount?.scope === discoveryScope && toolCount.count) || "— / —"}`,
                                        children: (
                                            <McpToolsPanel
                                                key={discoveryScope}
                                                connection={connection}
                                                revision={configuration.revision}
                                                transport={transport}
                                                onCount={(count) =>
                                                    setToolCount({
                                                        scope: discoveryScope,
                                                        ...(count === undefined ? {} : { count }),
                                                    })
                                                }
                                                onChange={(value) => {
                                                    setConfiguration((previous) =>
                                                        !previous ||
                                                        value.revision >= previous.revision
                                                            ? value
                                                            : previous,
                                                    );
                                                    setNotice(
                                                        "工具批准已更新，新 Run 将使用当前配置。",
                                                    );
                                                }}
                                            />
                                        ),
                                    },
                                    {
                                        key: "skills",
                                        label: `Skills · ${(skillCount?.scope === discoveryScope && skillCount.count) || "— / —"}`,
                                        forceRender: connection.authentication === "current-user",
                                        children: (
                                            <McpSkillsPanel
                                                key={discoveryScope}
                                                connection={connection}
                                                revision={configuration.revision}
                                                transport={transport}
                                                onCount={(count) =>
                                                    setSkillCount({
                                                        scope: discoveryScope,
                                                        ...(count === undefined ? {} : { count }),
                                                    })
                                                }
                                                onChange={(value) => {
                                                    setConfiguration((previous) =>
                                                        !previous ||
                                                        value.revision >= previous.revision
                                                            ? value
                                                            : previous,
                                                    );
                                                    setNotice(
                                                        "Skill 批准已更新，新 Run 将使用当前配置。",
                                                    );
                                                }}
                                            />
                                        ),
                                    },
                                ]}
                            />
                        </>
                    ) : (
                        <Empty description="从左侧新增或选择一个 MCP，分别管理工具和 Skills" />
                    )}
                </ProCard>
            </div>
            <Modal
                title={editor?.row ? "编辑 MCP 连接" : "新增 MCP 连接"}
                open={!!editor}
                width={680}
                onCancel={() => {
                    if (!working) setEditor(undefined);
                }}
                okText="保存连接"
                cancelText="取消"
                confirmLoading={working === "save"}
                onOk={() => form.submit()}
            >
                <Form
                    form={form}
                    layout="vertical"
                    className="mcp-connection-form"
                    onValuesChange={(changed: Partial<Omit<McpConnectionInput, "revision">>) => {
                        if ("endpoint" in changed || "authProfileId" in changed) {
                            form.setFieldValue("token", undefined);
                            form.setFieldValue("discoveryToken", undefined);
                            setReplacingToken(false);
                        }
                    }}
                    onFinish={(values) => {
                        if (!configuration) return;
                        if (!values.token?.trim()) delete values.token;
                        else values.token = values.token.trim();
                        if (!values.discoveryToken?.trim()) delete values.discoveryToken;
                        void update(
                            "save",
                            () =>
                                transport.saveMcpConnection(
                                    { ...values, revision: configuration.revision },
                                    !!editor?.row,
                                ),
                            "连接已保存，平台将重新测试连接并发现工具。",
                        ).then((ok) => {
                            if (ok) {
                                setActiveServer(values.serverId);
                                setConnectionTab("tools");
                                form.resetFields();
                                setEditor(undefined);
                            }
                        });
                    }}
                >
                    <fieldset className="mcp-connection-section">
                        <legend>连接信息</legend>
                        <div className="mcp-connection-identity">
                            <Form.Item
                                name="serverId"
                                label="连接标识"
                                rules={[
                                    { required: true },
                                    {
                                        pattern: /^[a-z0-9][a-z0-9._-]{1,63}$/,
                                        message: "使用 2–64 位小写字母、数字、点、下划线或连字符",
                                    },
                                ]}
                            >
                                <Input
                                    disabled={!!editor?.row}
                                    placeholder="例如 business-mcp"
                                    maxLength={64}
                                />
                            </Form.Item>
                            <Form.Item
                                name="name"
                                label="连接名称"
                                rules={[{ required: true, whitespace: true }]}
                            >
                                <Input placeholder="填写便于识别的名称" maxLength={100} />
                            </Form.Item>
                        </div>
                        <Form.Item
                            name="endpoint"
                            label="HTTP 服务地址"
                            rules={[
                                { required: true, message: "请输入 MCP 服务地址" },
                                {
                                    validator: (_rule, value: unknown) => {
                                        if (value === undefined || value === "")
                                            return Promise.resolve();
                                        try {
                                            if (
                                                typeof value !== "string" ||
                                                !/^https?:\/\//i.test(value) ||
                                                /\s/.test(value)
                                            )
                                                throw new Error("Invalid endpoint");
                                            const url = new URL(value);
                                            if (
                                                !url.hostname ||
                                                url.username ||
                                                url.password ||
                                                url.hash
                                            )
                                                throw new Error("Invalid endpoint");
                                            return Promise.resolve();
                                        } catch {
                                            return Promise.reject(
                                                new Error(
                                                    "请输入完整的 HTTP 或 HTTPS 地址，不包含账号、密码或片段",
                                                ),
                                            );
                                        }
                                    },
                                },
                            ]}
                        >
                            <Input placeholder="https://mcp.example.com/mcp" maxLength={2000} />
                        </Form.Item>
                    </fieldset>
                    <fieldset className="mcp-connection-section">
                        <legend>认证</legend>
                        <Form.Item
                            name="authProfileId"
                            label="认证方式"
                            rules={[
                                { required: true },
                                {
                                    validator: (_rule, value: string | undefined) =>
                                        authenticationOptions.some(
                                            (option) => option.value === value && option.disabled,
                                        )
                                            ? Promise.reject(
                                                  new Error("公开访问和访问令牌要求使用 HTTPS。"),
                                              )
                                            : Promise.resolve(),
                                },
                            ]}
                        >
                            <Radio.Group
                                className="mcp-auth-options"
                                aria-label="认证方式"
                                options={authenticationOptions.map((option) => {
                                    const currentUser = option.value === "managed-current-user";
                                    const publicAccess = option.value === "public";
                                    const label = currentUser
                                        ? "当前用户认证"
                                        : publicAccess
                                          ? "公开访问"
                                          : option.label;
                                    const help = currentUser
                                        ? "从业务系统助手进入时会自动接续本人业务票证。独立登录且未接续票证时，可点击「设置业务票证」手动填写。工具和 Skills 的发现使用管理发现凭证。"
                                        : publicAccess
                                          ? "使用 HTTPS 连接，不发送认证凭证。"
                                          : "使用 HTTPS 连接，由平台发送配置的访问令牌。";
                                    return {
                                        ...option,
                                        label: (
                                            <span className="mcp-auth-option-label">
                                                {label}
                                                <Tooltip title={help} trigger={["hover", "focus"]}>
                                                    <span
                                                        className="mcp-auth-option-help"
                                                        tabIndex={0}
                                                        aria-label={help}
                                                        onClick={(event) => event.preventDefault()}
                                                    >
                                                        <InfoCircleOutlined aria-hidden="true" />
                                                    </span>
                                                </Tooltip>
                                            </span>
                                        ),
                                    };
                                })}
                            />
                        </Form.Item>
                        {authProfile === "managed-current-user" && (
                            <Form.Item
                                name="discoveryToken"
                                label={
                                    <span className="mcp-token-label">
                                        管理发现凭证
                                        {savedDiscoveryToken && <Tag color="blue">已配置</Tag>}
                                    </span>
                                }
                                preserve={false}
                                extra="用于连接测试、发现工具与 Skills，以及读取受支持的脱敏审计。留空保留已保存的凭证。"
                                rules={[
                                    {
                                        required: !savedDiscoveryToken,
                                        message: "请输入管理发现凭证。",
                                    },
                                    {
                                        pattern: /^\S{32,8192}$/,
                                        message: "请输入 32–8192 个非空白字符。",
                                    },
                                ]}
                            >
                                <Input.Password
                                    autoComplete="new-password"
                                    maxLength={8192}
                                    placeholder={
                                        savedDiscoveryToken
                                            ? "••••••••••••••••"
                                            : "输入管理发现凭证"
                                    }
                                />
                            </Form.Item>
                        )}
                        {authProfile === "access-token" && (
                            <Form.Item
                                label={
                                    <span className="mcp-token-label">
                                        访问票证
                                        <Tag color={savedToken ? "blue" : "default"}>
                                            {savedToken ? "已配置" : "未配置"}
                                        </Tag>
                                    </span>
                                }
                                extra={
                                    savedToken && !replacingToken
                                        ? "共享访问令牌已加密保存。获准使用此连接的用户共用该令牌。"
                                        : savedToken
                                          ? "填写新票证；留空保留原票证。"
                                          : "在此填写共享访问令牌，保存后供获准使用此连接的用户共用。"
                                }
                            >
                                {savedToken && !replacingToken ? (
                                    <div className="mcp-token-control">
                                        <Input.Password
                                            value="••••••••••••••••"
                                            readOnly
                                            visibilityToggle={false}
                                            aria-label="已配置的访问票证（安全掩码）"
                                        />
                                        <Button onClick={() => setReplacingToken(true)}>
                                            更换票证
                                        </Button>
                                    </div>
                                ) : (
                                    <div className="mcp-token-control">
                                        <Form.Item name="token" noStyle preserve={false}>
                                            <Input.Password
                                                autoComplete="new-password"
                                                maxLength={8192}
                                                placeholder={
                                                    savedToken ? "输入新票证" : "输入访问票证"
                                                }
                                            />
                                        </Form.Item>
                                        {savedToken && (
                                            <Button
                                                onClick={() => {
                                                    form.setFieldValue("token", undefined);
                                                    setReplacingToken(false);
                                                }}
                                            >
                                                取消更换
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </Form.Item>
                        )}
                    </fieldset>
                    <Alert
                        className="mcp-connection-guidance"
                        type="info"
                        showIcon
                        title="保存后自动测试连接"
                        description="更新地址、认证或票证后，需重新审批工具与 Skills。"
                    />
                </Form>
            </Modal>
            {credential && (
                <McpPersonalCredentialModal
                    key={credential.serverId}
                    connection={credential}
                    onClose={() => setCredential(undefined)}
                    onSaved={() => {
                        setCredential(undefined);
                        setNotice("本人业务票证已保存，业务有效性由调用时校验。");
                    }}
                />
            )}
        </main>
    );
}
