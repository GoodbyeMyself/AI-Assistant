/** 身份Gate模块，负责 src/layout 下的实现。 */

import { AssistantBrandIcon } from "@assistant/assistant-ui";
import {
    ArrowRightOutlined,
    LockOutlined,
    ReloadOutlined,
    SafetyCertificateOutlined,
} from "@ant-design/icons";
import { Button, Spin } from "antd";

import { assistantAppName } from "../config/brand.js";
import "./identity-gate.css";

/** 渲染身份Gate组件。 */
export function IdentityGate({ failed }: { failed: boolean }) {
    return (
        <div className="identity-gate">
            <header className="identity-gate__brand">
                <span className="identity-gate__brand-icon">
                    <AssistantBrandIcon />
                </span>
                <span>{assistantAppName}</span>
            </header>
            <main className="identity-gate__main">
                <section
                    className="identity-gate__card"
                    aria-labelledby="identity-gate-title"
                    aria-busy={!failed}
                >
                    <div className="identity-gate__context">
                        <span className="identity-gate__symbol" aria-hidden="true">
                            {failed ? <LockOutlined /> : <Spin size="small" />}
                        </span>
                        <span className="identity-gate__eyebrow">工作空间访问</span>
                    </div>
                    <div role="status" aria-live="polite">
                        <h1 id="identity-gate-title">{failed ? "登录以继续" : "正在验证身份"}</h1>
                        <p className="identity-gate__description">
                            {failed
                                ? "请先登录业务系统，再返回这里继续使用助手。"
                                : "正在连接你的工作空间，请稍候。"}
                        </p>
                    </div>
                    {failed ? (
                        <div className="identity-gate__actions">
                            <Button
                                type="primary"
                                href={String(import.meta.env["VITE_IDENTITY_LOGIN_URL"] ?? "/")}
                            >
                                前往业务系统登录 <ArrowRightOutlined />
                            </Button>
                            <Button
                                icon={<ReloadOutlined />}
                                onClick={() => window.location.reload()}
                            >
                                已登录，重新验证
                            </Button>
                        </div>
                    ) : null}
                    <div className="identity-gate__notice">
                        <SafetyCertificateOutlined aria-hidden="true" />
                        <span>使用业务系统身份与现有访问权限</span>
                    </div>
                </section>
                {failed ? (
                    <p className="identity-gate__help">登录遇到问题？请确认业务系统可正常访问。</p>
                ) : null}
            </main>
        </div>
    );
}
