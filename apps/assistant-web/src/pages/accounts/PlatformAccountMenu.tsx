import { useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Button, Form, Input, Modal, Space, Typography } from "antd";
import { accountRequest, sessionExpiredEvent, type PlatformUser } from "./api.js";

export function PlatformAccountMenu({ user }: { user: PlatformUser }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [form] = Form.useForm<{ currentPassword: string; password: string }>();
  return (
    <>
      <Space vertical>
        <Typography.Text strong>{user.displayName}</Typography.Text>
        <Link to="/my-connections">我的 MCP 连接</Link>
        {user.isAdmin && <Link to="/accounts">账号管理</Link>}
        <Button
          type="text"
          onClick={() => {
            setError(undefined);
            setOpen(true);
          }}
        >
          修改密码
        </Button>
        <Button
          loading={busy}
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
          退出登录
        </Button>
        {!open && error && <Typography.Text type="danger">{error}</Typography.Text>}
      </Space>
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
        {error && <Alert type="error" title={error} />}
        <Form
          form={form}
          layout="vertical"
          preserve={false}
          onFinish={(values) => {
            setBusy(true);
            setError(undefined);
            void accountRequest("password", { method: "POST", body: JSON.stringify(values) })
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
          <Form.Item name="password" label="新密码" rules={[{ required: true, min: 12, max: 128 }]}>
            <Input.Password autoComplete="new-password" maxLength={128} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
