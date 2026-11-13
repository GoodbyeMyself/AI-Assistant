/** 管理员在 MCP 管理页设置本人的业务票证，复用逐用户加密绑定接口。 */

import { OperationFeedback } from "@assistant/assistant-ui";
import { useState } from "react";
import { Button, Form, Input, Modal, Typography } from "antd";
import { accountRequest } from "../accounts/api.js";

/** 仅提交当前账号的业务 Token；连接共享凭据和管理发现凭据不在这里修改。 */
export function McpPersonalCredentialModal({
    connection,
    onClose,
    onSaved,
}: {
    connection: { serverId: string; name: string };
    onClose: () => void;
    onSaved: () => void;
}) {
    const [form] = Form.useForm<{ token: string }>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    return (
        <Modal
            open
            title={`${connection.name} · 我的业务票证`}
            okText="保存本人票证"
            confirmLoading={busy}
            closable={!busy}
            maskClosable={!busy}
            keyboard={!busy}
            footer={(_, { OkBtn }) => (
                <>
                    <Button
                        disabled={busy}
                        onClick={() => {
                            form.resetFields();
                            setError(undefined);
                        }}
                    >
                        清除
                    </Button>
                    <OkBtn />
                </>
            )}
            onCancel={() => {
                form.resetFields();
                onClose();
            }}
            onOk={() => form.submit()}
        >
            <Typography.Paragraph type="secondary">
                用于你本人调用该系统的业务接口，加密保存且不回显，不共享给其他用户。
                保存不代表业务授权已通过，业务有效性由实际调用校验。平台最长保留 24 小时，不延长
                Token 自身有效期。 后续从对应业务系统助手进入时，优先接续当时的业务身份。
            </Typography.Paragraph>
            {error && <OperationFeedback content={error} />}
            <Form
                form={form}
                layout="vertical"
                preserve={false}
                onFinish={({ token }) => {
                    if (busy) return;
                    setBusy(true);
                    setError(undefined);
                    void accountRequest(`mcp-connections/${connection.serverId}`, {
                        method: "POST",
                        body: JSON.stringify({ mode: "token", token }),
                    })
                        .then(() => {
                            form.resetFields();
                            onSaved();
                        })
                        .catch((reason: unknown) => {
                            setError(
                                reason instanceof Error ? reason.message : "业务票证保存失败。",
                            );
                        })
                        .finally(() => {
                            // 失败也清空秘密输入，服务端不会向页面回传已保存的 Token。
                            form.setFieldValue("token", "");
                            setBusy(false);
                        });
                }}
            >
                <Form.Item
                    name="token"
                    label="业务访问令牌"
                    rules={[{ required: true, whitespace: true, message: "请输入业务访问令牌" }]}
                >
                    <Input.Password
                        disabled={busy}
                        autoComplete="new-password"
                        maxLength={8192}
                        placeholder="粘贴此业务系统签发的 Token"
                    />
                </Form.Item>
            </Form>
        </Modal>
    );
}
