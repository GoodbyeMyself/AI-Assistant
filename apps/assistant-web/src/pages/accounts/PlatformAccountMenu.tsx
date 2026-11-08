/** 壳层账户菜单：MCP 入口、改密（本地账号）与退出，并处理会话失效事件。 */

import { OperationFeedback } from "@assistant/assistant-ui";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Form, Input, Modal, Typography } from "antd";
import {
    ApiOutlined,
    SettingOutlined,
    TeamOutlined,
    LockOutlined,
    LogoutOutlined,
    LoadingOutlined,
    RightOutlined,
} from "@ant-design/icons";
import { accountRequest, sessionExpiredEvent, type PlatformUser } from "./api.js";

export function PlatformAccountMenu({
    user,
    onAction,
}: {
    user: PlatformUser;
    onAction?: () => void;
}) {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [form] = Form.useForm<{ currentPassword: string; password: string }>();
    return (
        <>
            <div className="platform-account-menu">
                <div className="platform-account-menu-header">
                    <span className="platform-account-menu-avatar" aria-hidden="true">
                        {user.displayName
                            .trim()
                            .split(/\s+/)
                            .map((part) => part[0])
                            .slice(0, 2)
                            .join("")
                            .toUpperCase() || "U"}
                    </span>
                    <div className="platform-account-menu-identity">
                        <strong>{user.displayName}</strong>
                        <span>
                            {user.isAdmin
                                ? "平台管理员"
                                : user.accountType === "host"
                                  ? "业务账号登录"
                                  : "平台账号"}
                        </span>
                    </div>
                </div>
                <nav className="platform-account-menu-links" aria-label="账户选项">
                    <Link
                        className="platform-account-menu-item"
                        to="/models?tab=preferences"
                        onClick={onAction}
                    >
                        <SettingOutlined />
                        <span>表达偏好</span>
                        <RightOutlined className="platform-account-menu-chevron" />
                    </Link>
                    {!user.isAdmin && (
                        <Link
                            className="platform-account-menu-item"
                            to="/my-connections"
                            onClick={onAction}
                        >
                            <ApiOutlined />
                            <span>MCP 连接</span>
                            <RightOutlined className="platform-account-menu-chevron" />
                        </Link>
                    )}
                    {user.isAdmin && (
                        <Link
                            className="platform-account-menu-item"
                            to="/accounts"
                            onClick={onAction}
                        >
                            <TeamOutlined />
                            <span>账号管理</span>
                            <RightOutlined className="platform-account-menu-chevron" />
                        </Link>
                    )}
                    {user.accountType !== "host" && (
                        <button
                            className="platform-account-menu-item"
                            type="button"
                            onClick={() => {
                                setError(undefined);
                                setOpen(true);
                                onAction?.();
                            }}
                        >
                            <LockOutlined />
                            <span>修改密码</span>
                        </button>
                    )}
                </nav>
                {user.accountType === "host" && (
                    <div className="platform-account-menu-note">密码与登录由业务系统管理</div>
                )}
                <div className="platform-account-menu-divider" />
                <button
                    className="platform-account-menu-item"
                    type="button"
                    disabled={busy}
                    aria-busy={busy}
                    onClick={() => {
                        setBusy(true);
                        void accountRequest("logout", { method: "POST" })
                            .then(() => window.dispatchEvent(new Event(sessionExpiredEvent)))
                            .catch((reason: unknown) =>
                                setError(reason instanceof Error ? reason.message : "退出失败。"),
                            )
                            .finally(() => setBusy(false));
                    }}
                >
                    {busy ? <LoadingOutlined /> : <LogoutOutlined />}
                    <span>{busy ? "正在退出…" : "退出登录"}</span>
                </button>
                <OperationFeedback content={error} />
            </div>
            <Modal
                title="修改密码"
                open={open}
                onCancel={() => {
                    if (!busy) {
                        setOpen(false);
                        form.resetFields();
                    }
                }}
                onOk={() => form.submit()}
                confirmLoading={busy}
                destroyOnHidden
            >
                <Typography.Paragraph type="secondary">
                    修改后所有平台登录会话与业务 MCP 绑定失效，请重新登录并绑定业务账号。
                </Typography.Paragraph>
                <Form
                    form={form}
                    layout="vertical"
                    preserve={false}
                    onFinish={(values) => {
                        setBusy(true);
                        setError(undefined);
                        void accountRequest("password", {
                            method: "POST",
                            body: JSON.stringify(values),
                        })
                            .then(() => {
                                form.resetFields();
                                setOpen(false);
                                window.dispatchEvent(new Event(sessionExpiredEvent));
                            })
                            .catch((reason: unknown) =>
                                setError(reason instanceof Error ? reason.message : "修改失败。"),
                            )
                            .finally(() => setBusy(false));
                    }}
                >
                    <Form.Item name="currentPassword" label="当前密码" rules={[{ required: true }]}>
                        <Input.Password autoComplete="current-password" maxLength={128} />
                    </Form.Item>
                    <Form.Item
                        name="password"
                        label="新密码"
                        rules={[{ required: true, min: 12, max: 128 }]}
                    >
                        <Input.Password autoComplete="new-password" maxLength={128} />
                    </Form.Item>
                </Form>
            </Modal>
        </>
    );
}
