import { AssistantBrandIcon } from "@assistant/assistant-ui";
import { ArrowRightOutlined, LockOutlined, ReloadOutlined, SafetyCertificateOutlined } from "@ant-design/icons";
import { Button, Spin } from "antd";

import { assistantAppName } from "../config/brand.js";
import "./identity-gate.css";

export function IdentityGate({ failed }: { failed: boolean }) {
  return (
    <div className="identity-gate">
      <header className="identity-gate__brand">
        <span className="identity-gate__brand-icon"><AssistantBrandIcon /></span>
        <span>{assistantAppName}</span>
      </header>
      <main className="identity-gate__main">
        <section className="identity-gate__card" aria-labelledby="identity-gate-title" aria-busy={!failed}>
          <div className="identity-gate__symbol" aria-hidden="true">
            {failed ? <LockOutlined /> : <Spin size="large" />}
          </div>
          <p className="identity-gate__eyebrow">你的智能工作伙伴</p>
          <div role="status" aria-live="polite">
            <h1 id="identity-gate-title">{failed ? "登录后，开启智能协作" : "正在验证你的登录身份"}</h1>
            <p className="identity-gate__description">
              {failed
                ? "暂未获取到有效的登录身份。请先登录业务系统，再返回这里继续使用助手。"
                : "正在连接你的工作空间，请稍候。"}
            </p>
          </div>
          {failed ? (
            <div className="identity-gate__actions">
              <Button type="primary" size="large" href={String(import.meta.env["VITE_IDENTITY_LOGIN_URL"] ?? "/")}>
                前往业务系统登录 <ArrowRightOutlined />
              </Button>
              <Button size="large" icon={<ReloadOutlined />} onClick={() => window.location.reload()}>
                我已登录，重新验证
              </Button>
            </div>
          ) : null}
          <div className="identity-gate__notice">
            <SafetyCertificateOutlined aria-hidden="true" />
            <span>使用业务系统身份，沿用你的访问权限</span>
          </div>
        </section>
        {failed ? <p className="identity-gate__help">已登录仍无法进入？请确认业务系统可正常访问后重试。</p> : null}
      </main>
      <footer className="identity-gate__footer">让每一次提问，都更接近答案</footer>
    </div>
  );
}
