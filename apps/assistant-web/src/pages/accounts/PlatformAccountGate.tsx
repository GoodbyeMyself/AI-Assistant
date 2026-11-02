import { useEffect, useState, type ReactNode } from "react";
import { Alert, Button, Form, Input, Spin } from "antd";
import { AssistantBrandIcon } from "@assistant/assistant-ui";
import { assistantAppName } from "../../config/brand.js";
import { accountRequest, sessionExpiredEvent, type PlatformUser } from "./api.js";
import "./accounts.css";

export function PlatformAccountGate({
  enabled,
  children,
}: {
  enabled: boolean;
  children: (user: PlatformUser | undefined) => ReactNode;
}) {
  const [state, setState] = useState<"loading" | "legacy" | "login" | "ready" | "error">(
    enabled ? "loading" : "legacy",
  );
  const [user, setUser] = useState<PlatformUser>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<{ username: string; password: string }>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const expired = () => {
      setUser(undefined);
      setState("login");
      form.resetFields();
    };
    window.addEventListener(sessionExpiredEvent, expired);
    void (async () => {
      try {
        const config = await accountRequest<{ platformAccounts: boolean }>("config");
        if (!active) return;
        if (!config.platformAccounts) {
          setState("legacy");
          return;
        }
        const response = await fetch("/api/v1/auth/session", {
          credentials: "same-origin",
          redirect: "error",
          cache: "no-store",
        });
        if (!active) return;
        if (response.status === 401) {
          setState("login");
          return;
        }
        if (!response.ok) throw new Error("平台账号服务暂不可用，请稍后重试。");
        const value = (await response.json()) as PlatformUser;
        if (active) {
          setUser(value);
          setState("ready");
        }
      } catch (reason) {
        if (active) {
          setError(reason instanceof Error ? reason.message : "登录服务暂不可用。");
          setState("error");
        }
      }
    })();
    return () => {
      active = false;
      window.removeEventListener(sessionExpiredEvent, expired);
    };
  }, [enabled, form]);
  if (state === "legacy") return children(undefined);
  if (state === "ready" && user) return children(user);
  return (
    <main className="platform-login">
      <section className="platform-login-card" aria-labelledby="platform-login-title">
        <div className="platform-login-brand">
          <AssistantBrandIcon />
          <span>{assistantAppName}</span>
        </div>
        <h1 id="platform-login-title">登录智能体平台</h1>
        <p className="platform-login-description">
          使用管理员为你创建的平台账号登录。业务系统在使用对应 MCP 时单独授权。
        </p>
        {error && <Alert type="error" showIcon title={error} />}
        {state === "loading" ? (
          <Spin tip="正在检查登录状态" />
        ) : state === "error" ? (
          <Button onClick={() => window.location.reload()}>重新连接</Button>
        ) : (
          <Form
            form={form}
            layout="vertical"
            onFinish={(values) => {
              setBusy(true);
              setError(undefined);
              void accountRequest("login", { method: "POST", body: JSON.stringify(values) })
                .then(() => accountRequest<PlatformUser>("session"))
                .then((value) => {
                  form.resetFields();
                  setUser(value);
                  setState("ready");
                })
                .catch((reason: unknown) => {
                  setError(reason instanceof Error ? reason.message : "登录失败。");
                  form.setFieldValue("password", "");
                })
                .finally(() => setBusy(false));
            }}
          >
            <Form.Item
              name="username"
              label="账号"
              rules={[{ required: true, message: "请输入账号" }]}
            >
              <Input autoComplete="username" maxLength={64} disabled={busy} />
            </Form.Item>
            <Form.Item
              name="password"
              label="密码"
              rules={[{ required: true, message: "请输入密码" }]}
            >
              <Input.Password autoComplete="current-password" maxLength={128} disabled={busy} />
            </Form.Item>
            <Button type="primary" htmlType="submit" block loading={busy}>
              登录
            </Button>
          </Form>
        )}
      </section>
    </main>
  );
}
