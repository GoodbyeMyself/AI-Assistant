/** 管理员配置 MCP 业务登录提供方（Cookie/Token 绑定与身份 JSONPath）。 */

import { useEffect, useState } from "react";
import { Alert, Checkbox, Collapse, Form, Input, InputNumber, Modal, Typography } from "antd";
import { accountRequest } from "../accounts/api.js";

/** 业务票证状态视图；随 v2 凭据落地后由平台统一展示替换。 */
interface MyMcpConnection {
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

type Settings = {
    endpoint: string;
    loginUrl?: string;
    tenantId: string;
    cookieName: string;
    localHttp: boolean;
    idPath: string;
    displayNamePath: string;
    rolePath: string;
    statusPath: string;
    activeStatus: string;
    adminRoles: string;
    bindingHours: number;
};
interface ProviderSettings {
    configured: boolean;
    settings: null | {
        identity: Omit<Settings, "adminRoles"> & { adminRoles: string[]; allowedOrigin: string };
        loginUrl?: string;
        bindingHours: number;
    };
}

export function McpProviderModal({
    connection,
    onClose,
    onSaved,
}: {
    connection: Pick<MyMcpConnection, "serverId" | "name"> | undefined;
    onClose: () => void;
    onSaved: () => void;
}) {
    const [form] = Form.useForm<Settings>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    useEffect(() => {
        if (!connection) return;
        let active = true;
        // 每次打开 Modal 按 serverId 拉取已保存的 provider 表单初值。
        setBusy(true);
        setError(undefined);
        form.resetFields();
        void accountRequest<ProviderSettings>(`mcp-connections/${connection.serverId}/provider`)
            .then((result) => {
                if (!active) return;
                const identity = result.settings?.identity;
                form.setFieldsValue(
                    identity
                        ? {
                              ...identity,
                              adminRoles: identity.adminRoles.join(","),
                              loginUrl: result.settings?.loginUrl ?? "",
                              bindingHours: result.settings?.bindingHours ?? 8,
                          }
                        : { localHttp: false, bindingHours: 8, adminRoles: "" },
                );
            })
            .catch((reason: unknown) => {
                if (active) setError(reason instanceof Error ? reason.message : "配置加载失败。");
            })
            .finally(() => {
                if (active) setBusy(false);
            });
        return () => {
            active = false;
        };
    }, [connection, form]);
    return (
        <Modal
            title={`业务认证设置 · ${connection?.name ?? ""}`}
            open={Boolean(connection)}
            onCancel={() => {
                if (!busy) {
                    form.resetFields();
                    onClose();
                }
            }}
            onOk={() => form.submit()}
            confirmLoading={busy}
            okButtonProps={{ disabled: busy }}
            width={620}
            destroyOnHidden
        >
            <Typography.Paragraph type="secondary">
                仅用于验证此 MCP
                的业务账号。若预填了部署已有配置，请确认属于当前系统后保存；更改配置会要求用户重新绑定。此处不填写用户密码或访问令牌。
            </Typography.Paragraph>
            {error && <Alert type="error" showIcon title={error} />}
            <Form
                form={form}
                layout="vertical"
                preserve={false}
                disabled={busy}
                onFinish={(values) => {
                    if (!connection) return;
                    setBusy(true);
                    setError(undefined);
                    try {
                        const endpoint = new URL(values.endpoint);
                        const payload = {
                            bindingHours: values.bindingHours,
                            ...(values.loginUrl?.trim()
                                ? { loginUrl: values.loginUrl.trim() }
                                : {}),
                            identity: {
                                endpoint: endpoint.toString(),
                                allowedOrigin: endpoint.origin,
                                tenantId: values.tenantId,
                                cookieName: values.cookieName,
                                localHttp: values.localHttp ?? false,
                                idPath: values.idPath,
                                displayNamePath: values.displayNamePath,
                                rolePath: values.rolePath,
                                statusPath: values.statusPath,
                                activeStatus: values.activeStatus,
                                adminRoles: (values.adminRoles ?? "")
                                    .split(",")
                                    .map((role) => role.trim())
                                    .filter(Boolean),
                            },
                        };
                        void accountRequest(`mcp-connections/${connection.serverId}/provider`, {
                            method: "PUT",
                            body: JSON.stringify(payload),
                        })
                            .then(() => {
                                form.resetFields();
                                onSaved();
                            })
                            .catch((reason: unknown) =>
                                setError(reason instanceof Error ? reason.message : "保存失败。"),
                            )
                            .finally(() => setBusy(false));
                    } catch {
                        setError("请输入有效的业务身份接口地址。");
                        setBusy(false);
                    }
                }}
            >
                <Form.Item
                    name="endpoint"
                    label="业务身份接口"
                    extra="必须返回当前令牌对应的可信用户资料；HTTPS 使用固定目标校验，本地 HTTP 仅允许部署已批准的来源。"
                    rules={[{ required: true, type: "url" }]}
                >
                    <Input placeholder="https://business.example/api/me" maxLength={2000} />
                </Form.Item>
                <Form.Item name="loginUrl" label="业务登录页面" rules={[{ type: "url" }]}>
                    <Input placeholder="https://business.example/login" maxLength={2000} />
                </Form.Item>
                <Form.Item
                    name="tenantId"
                    label="该业务系统的租户标识"
                    rules={[{ required: true, max: 100 }]}
                >
                    <Input maxLength={100} />
                </Form.Item>
                <Form.Item
                    name="cookieName"
                    label="业务登录 Cookie 名称"
                    extra="只有当前站点实际收到的登录 Cookie 才能用于登录态绑定；跨域时用户提供访问令牌。"
                    rules={[{ required: true, pattern: /^[A-Za-z0-9_]+$/ }]}
                >
                    <Input maxLength={100} />
                </Form.Item>
                <Form.Item
                    name="bindingHours"
                    label="平台授权最长保留时间（小时）"
                    rules={[{ required: true, type: "integer", min: 1, max: 24 }]}
                >
                    <InputNumber min={1} max={24} />
                </Form.Item>
                <Form.Item name="localHttp" valuePropName="checked">
                    <Checkbox>使用已批准的本地私网 HTTP 身份接口</Checkbox>
                </Form.Item>
                <Collapse
                    size="small"
                    defaultActiveKey={["fields"]}
                    items={[
                        {
                            key: "fields",
                            label: "身份字段映射与业务审计角色",
                            forceRender: true,
                            children: (
                                <>
                                    {(
                                        [
                                            ["idPath", "用户 ID 字段路径"],
                                            ["displayNamePath", "显示名称字段路径"],
                                            ["rolePath", "角色字段路径"],
                                            ["statusPath", "账号状态字段路径"],
                                            ["activeStatus", "有效账号状态值"],
                                        ] as const
                                    ).map(([name, label]) => (
                                        <Form.Item
                                            key={name}
                                            name={name}
                                            label={label}
                                            rules={[{ required: true }]}
                                        >
                                            <Input maxLength={200} />
                                        </Form.Item>
                                    ))}
                                    <Form.Item
                                        name="adminRoles"
                                        label="允许管理该业务审计的上游角色"
                                        extra="多个角色以英文逗号分隔。只用于该业务的审计授权，不授予平台管理员权限。留空则不开放业务审计。"
                                    >
                                        <Input maxLength={1000} />
                                    </Form.Item>
                                </>
                            ),
                        },
                    ]}
                />
            </Form>
        </Modal>
    );
}
