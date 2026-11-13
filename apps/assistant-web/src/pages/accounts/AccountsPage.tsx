/** 平台管理员维护本地账号：列表、创建、重置密码与启停。 */

import { KeyOutlined, StopOutlined, PlayCircleOutlined } from "@ant-design/icons";
import { RowActionButton } from "../../components/RowActionButton.js";
import { CreateButton } from "../../components/CreateButton.js";
import { FloatingNotice } from "@assistant/assistant-ui";

import { OperationFeedback } from "@assistant/assistant-ui";
import { useCallback, useEffect, useState } from "react";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { Button, Form, Input, Modal, Popconfirm, Select, Space, Tag } from "antd";
import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { QueryTableToolbar } from "../../components/QueryTableToolbar.js";
import { RefreshButton } from "../../components/RefreshButton.js";
import { accountRequest, type AccountRow, type PlatformUser } from "./api.js";

export function AccountsPage({ user }: { user: PlatformUser }) {
    const [rows, setRows] = useState<AccountRow[]>([]);
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [open, setOpen] = useState(false);
    const [resetUser, setResetUser] = useState<AccountRow>();
    const [resetForm] = Form.useForm<{ password: string }>();
    const [form] = Form.useForm<{
        username: string;
        displayName: string;
        password: string;
        role: "user" | "admin";
    }>();
    const load = useCallback(async () => {
        setBusy(true);
        setError(undefined);
        try {
            const result = await accountRequest<{ items: AccountRow[] }>("users");
            setRows(result.items);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "加载失败。");
        } finally {
            setBusy(false);
        }
    }, []);
    // 非管理员不请求用户列表，避免无权限接口报错。
    useEffect(() => {
        if (user.isAdmin) void load();
    }, [load, user.isAdmin]);
    if (!user.isAdmin) return <FloatingNotice type="warning" title="需要平台账号管理员权限" />;
    return (
        <PageContainer
            header={{
                title: "账号管理",
                subTitle: "管理平台独立账号；业务系统访问权限由对应 MCP 单独校验",
            }}
        >
            {error && <OperationFeedback content={error} />}
            <ProCard>
                <QueryTableToolbar
                    actions={
                        <>
                            <RefreshButton
                                label="刷新平台账号"
                                loading={busy}
                                onClick={() => void load()}
                            />
                            <CreateButton
                                disabled={busy}
                                onClick={() => {
                                    setError(undefined);
                                    setOpen(true);
                                }}
                            >
                                创建账号
                            </CreateButton>
                        </>
                    }
                />
                <Table<AccountRow>
                    rowKey="id"
                    dataSource={rows}
                    loading={busy}
                    scroll={{ x: 700 }}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                    columns={[
                        { title: "账号", dataIndex: "username" },
                        { title: "显示名称", dataIndex: "displayName" },
                        {
                            title: "登录方式",
                            render: (_, row) =>
                                row.accountType === "host" ? "宿主登录" : "本地账号",
                        },
                        {
                            title: "平台角色",
                            render: (_, row) => (row.role === "admin" ? "管理员" : "普通用户"),
                        },
                        {
                            title: "状态",
                            render: (_, row) => (
                                <Tag color={row.disabled ? "default" : "blue"}>
                                    {row.disabled ? "已停用" : "正常"}
                                </Tag>
                            ),
                        },
                        {
                            title: "操作",
                            render: (_, row) => (
                                <Space>
                                    <RowActionButton
                                        label="重置密码"
                                        icon={<KeyOutlined />}
                                        disabled={
                                            busy || row.id === user.id || row.accountType === "host"
                                        }
                                        onClick={() => {
                                            setError(undefined);
                                            setResetUser(row);
                                        }}
                                    />
                                    <Popconfirm
                                        title={
                                            row.disabled
                                                ? "启用此账号？"
                                                : "停用后该账号的所有平台登录会话立即失效，继续？"
                                        }
                                        onConfirm={() => {
                                            void (async () => {
                                                setBusy(true);
                                                setError(undefined);
                                                try {
                                                    await accountRequest(`users/${row.id}`, {
                                                        method: "PATCH",
                                                        body: JSON.stringify({
                                                            disabled: !row.disabled,
                                                        }),
                                                    });
                                                    await load();
                                                } catch (reason) {
                                                    setError(
                                                        reason instanceof Error
                                                            ? reason.message
                                                            : "操作失败。",
                                                    );
                                                } finally {
                                                    setBusy(false);
                                                }
                                            })();
                                        }}
                                    >
                                        <RowActionButton
                                            label={row.disabled ? "启用" : "停用"}
                                            icon={
                                                row.disabled ? (
                                                    <PlayCircleOutlined />
                                                ) : (
                                                    <StopOutlined />
                                                )
                                            }
                                            danger={!row.disabled}
                                            disabled={busy || row.id === user.id}
                                        />
                                    </Popconfirm>
                                </Space>
                            ),
                        },
                    ]}
                />
            </ProCard>
            <Modal
                title={`重置密码 · ${resetUser?.username ?? ""}`}
                open={Boolean(resetUser)}
                onOk={() => resetForm.submit()}
                confirmLoading={busy}
                onCancel={() => {
                    if (!busy) {
                        resetForm.resetFields();
                        setResetUser(undefined);
                    }
                }}
                destroyOnHidden
            >
                <FloatingNotice
                    type="info"
                    title="重置后该用户的平台会话和业务 MCP 绑定立即失效，请通过安全渠道交付新密码。"
                />
                <Form
                    form={resetForm}
                    layout="vertical"
                    preserve={false}
                    onFinish={(values) => {
                        if (!resetUser) return;
                        setBusy(true);
                        setError(undefined);
                        void accountRequest(`users/${resetUser.id}/password`, {
                            method: "POST",
                            body: JSON.stringify(values),
                        })
                            .then(() => {
                                resetForm.resetFields();
                                setResetUser(undefined);
                            })
                            .catch((reason: unknown) =>
                                setError(reason instanceof Error ? reason.message : "重置失败。"),
                            )
                            .finally(() => setBusy(false));
                    }}
                >
                    <Form.Item
                        name="password"
                        label="新密码"
                        rules={[{ required: true, min: 12, max: 128 }]}
                    >
                        <Input.Password autoComplete="new-password" maxLength={128} />
                    </Form.Item>
                </Form>
            </Modal>
            <Modal
                title="创建平台账号"
                open={open}
                confirmLoading={busy}
                onOk={() => form.submit()}
                onCancel={() => {
                    if (!busy) {
                        setOpen(false);
                        form.resetFields();
                    }
                }}
                destroyOnHidden
            >
                <Form
                    form={form}
                    layout="vertical"
                    preserve={false}
                    initialValues={{ role: "user" }}
                    onFinish={(values) => {
                        setBusy(true);
                        setError(undefined);
                        void accountRequest("users", {
                            method: "POST",
                            body: JSON.stringify(values),
                        })
                            .then(async () => {
                                form.resetFields();
                                setOpen(false);
                                await load();
                            })
                            .catch((reason: unknown) =>
                                setError(reason instanceof Error ? reason.message : "创建失败。"),
                            )
                            .finally(() => setBusy(false));
                    }}
                >
                    <Form.Item
                        name="username"
                        label="账号"
                        extra="3–64 位小写字母、数字、点、下划线或短横线，以字母开头。"
                        rules={[{ required: true, pattern: /^[a-z][a-z0-9._-]{2,63}$/ }]}
                    >
                        <Input maxLength={64} autoComplete="off" />
                    </Form.Item>
                    <Form.Item
                        name="displayName"
                        label="显示名称"
                        rules={[{ required: true, max: 100 }]}
                    >
                        <Input maxLength={100} />
                    </Form.Item>
                    <Form.Item
                        name="password"
                        label="初始密码"
                        extra="12–128 个字符；通过安全渠道交付，用户登录后可自行修改。"
                        rules={[{ required: true, min: 12, max: 128 }]}
                    >
                        <Input.Password autoComplete="new-password" maxLength={128} />
                    </Form.Item>
                    <Form.Item name="role" label="平台角色">
                        <Select
                            options={[
                                { value: "user", label: "普通用户" },
                                { value: "admin", label: "平台管理员" },
                            ]}
                        />
                    </Form.Item>
                </Form>
            </Modal>
        </PageContainer>
    );
}
