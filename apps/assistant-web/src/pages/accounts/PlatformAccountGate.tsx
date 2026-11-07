/** 平台账号门禁：legacy Cookie 身份、宿主交接与表单登录的统一入口。 */

import { OperationFeedback } from "@assistant/assistant-ui";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Form, Popconfirm, Space, Spin } from "antd";
import {
    ArrowRightOutlined,
    EyeInvisibleOutlined,
    EyeOutlined,
    LoadingOutlined,
    DisconnectOutlined,
    ReloadOutlined,
} from "@ant-design/icons";
import {
    AssistantBrandIcon,
    AssistantButton,
    AssistantInput,
    InputGroup,
    InputGroupAddon,
    InputGroupButton,
    InputGroupInput,
} from "@assistant/assistant-ui";
import { assistantAppName } from "../../config/brand.js";
import { accountRequest, sessionExpiredEvent, type PlatformUser } from "./api.js";
import {
    initialHostHandoff,
    beginHostLogin,
    beginCredentialHostLogin,
    completeHostLogin,
    type HostHandoffInfo,
} from "./host-handoff.js";
import "./accounts.css";

/** 登录表单密码框，支持显隐切换且不改变原生 input 属性透传。 */
function LoginPasswordInput(props: ComponentProps<"input">) {
    const [visible, setVisible] = useState(false);
    return (
        <InputGroup className="platform-login-control">
            <InputGroupInput {...props} type={visible ? "text" : "password"} />
            <InputGroupAddon align="inline-end">
                <InputGroupButton
                    size="icon-sm"
                    disabled={props.disabled}
                    aria-label={visible ? "隐藏密码" : "显示密码"}
                    aria-pressed={visible}
                    onClick={() => setVisible((value) => !value)}
                >
                    {visible ? (
                        <EyeInvisibleOutlined aria-hidden="true" />
                    ) : (
                        <EyeOutlined aria-hidden="true" />
                    )}
                </InputGroupButton>
            </InputGroupAddon>
        </InputGroup>
    );
}

/** 登录门禁：在平台用户就绪前渲染登录/交接 UI，就绪后交给子路由。 */
export function PlatformAccountGate({
    enabled,
    getAccessCredential,
    children,
}: {
    enabled: boolean;
    getAccessCredential?: () => string;
    children: (user: PlatformUser | undefined) => ReactNode;
}) {
    const navigate = useNavigate();
    const [state, setState] = useState<
        "loading" | "legacy" | "login" | "ready" | "error" | "choice"
    >(enabled ? "loading" : "legacy");
    const [user, setUser] = useState<PlatformUser>();
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [handoff, setHandoff] = useState<HostHandoffInfo>();
    const [handoffTicket, setHandoffTicket] = useState(initialHostHandoff);
    const [form] = Form.useForm<{ username: string; password: string }>();
    useEffect(() => {
        if (!enabled) return;
        let active = true;

        /** 会话 Cookie 失效时回到登录页，并清掉宿主交接中间态。 */
        const expired = () => {
            setUser(undefined);
            setHandoff(undefined);
            setState("login");
            form.resetFields();
        };
        window.addEventListener(sessionExpiredEvent, expired);
        void (async () => {
            try {
                const config = await accountRequest<{
                    platformAccounts: boolean;
                    hostHandoff?: boolean;
                }>("config");

                if (!active) return;

                // 未启用平台账号时走 legacy 布局；嵌入模式必须报错而非静默降级。
                if (!config.platformAccounts) {
                    if (getAccessCredential)
                        throw new Error(
                            "当前后端未启用平台账号模式，无法建立个人 MCP 工作空间。请启用账号及宿主交接配置。",
                        );
                    setState("legacy");
                    return;
                }

                // Bearer 嵌入：先换 web-ticket，再走宿主 inspect/choice 流程。
                if (getAccessCredential) {
                    if (!config.hostHandoff)
                        throw new Error("当前后端未配置宿主身份交接，请检查真实业务身份提供方。");
                    const login = await beginCredentialHostLogin(
                        getAccessCredential,
                        accountRequest,
                    );
                    if (!active) return;
                    setHandoffTicket(login.ticket);
                    if (login.result.kind === "choice") {
                        setHandoff(login.result.info);
                        setState("choice");
                    } else {
                        setUser(login.result.user);
                        setState("ready");
                    }
                    return;
                }

                // 独立 Web 打开且 URL 带一次性 hash 时，优先完成宿主交接。
                if (initialHostHandoff) {
                    if (!config.hostHandoff)
                        throw new Error("当前部署尚未启用宿主登录，请使用平台账号登录。");
                    const result = await beginHostLogin(initialHostHandoff, accountRequest);
                    if (!active) return;
                    if (result.kind === "choice") {
                        setHandoff(result.info);
                        setState("choice");
                    } else {
                        setUser(result.user);
                        setState("ready");
                    }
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
    }, [enabled, form, getAccessCredential]);

    /** 用户在冲突页选择切换宿主身份或关联到当前平台账号。 */
    const finishHandoff = (action: "switch" | "link") => {
        if (!handoffTicket || busy) return;
        setBusy(true);
        setError(undefined);
        void completeHostLogin(handoffTicket, action, accountRequest)
            .then((value) => {
                setHandoff(undefined);
                setUser(value);
                setState("ready");
            })
            .catch((reason: unknown) => {
                setError(
                    reason instanceof Error ? reason.message : "宿主登录失败，请从助手重新打开。",
                );
                setState("error");
            })
            .finally(() => setBusy(false));
    };

    /** 放弃宿主身份，复用已有平台 Cookie 会话进入工作台。 */
    const usePlatformAccount = () => {
        setBusy(true);
        setError(undefined);
        setHandoff(undefined);
        void fetch("/api/v1/auth/session", {
            credentials: "same-origin",
            redirect: "error",
            cache: "no-store",
        })
            .then(async (response) => {
                if (response.status === 401) {
                    setState("login");
                    return;
                }
                if (!response.ok) throw new Error("平台账号服务暂不可用。");
                setUser((await response.json()) as PlatformUser);
                setState("ready");
            })
            .catch((reason: unknown) => {
                setError(reason instanceof Error ? reason.message : "连接失败。");
                setState("error");
            })
            .finally(() => setBusy(false));
    };

    if (state === "legacy") return children(undefined);
    if (state === "ready" && user) return children(user);
    return (
        <div className="assistant-ai-elements platform-login">
            <header className="platform-login-header">
                <a
                    href="/"
                    className="platform-login-brand"
                    aria-label={`${assistantAppName} 首页`}
                >
                    <span className="platform-login-logo">
                        <AssistantBrandIcon />
                    </span>
                    <span>{assistantAppName}</span>
                </a>
            </header>
            <main className="platform-login-stage">
                <section
                    className={`platform-login-card${state === "error" ? " platform-login-card--error" : ""}`}
                    aria-labelledby="platform-login-title"
                    aria-busy={busy || state === "loading"}
                >
                    <div className="platform-login-heading">
                        {state === "error" && (
                            <span className="platform-login-status-icon" aria-hidden="true">
                                <DisconnectOutlined />
                            </span>
                        )}
                        <span className="platform-login-eyebrow">你的智能工作空间</span>
                        <h1 id="platform-login-title">
                            {state === "loading"
                                ? "正在进入工作台"
                                : state === "choice"
                                  ? "选择登录身份"
                                  : state === "error"
                                    ? "暂时无法进入"
                                    : "欢迎回来"}
                        </h1>
                        <p className="platform-login-description">
                            {state === "loading"
                                ? "马上就好，正在为你准备工作空间。"
                                : state === "choice"
                                  ? "当前浏览器中有另一个已登录的账号。"
                                  : state === "error"
                                    ? "当前登录未完成，你可以重新连接，或使用平台账号继续。"
                                    : "登录账号，继续你的工作。"}
                        </p>
                    </div>
                    {error &&
                        (state === "error" ? (
                            <div className="platform-login-error-note" role="alert">
                                <span className="platform-login-error-label">登录连接未完成</span>
                                <p>请确认业务系统的登录仍然有效，然后重新尝试。</p>
                                <details className="platform-login-error-details">
                                    <summary>查看连接详情</summary>
                                    <p>{error}</p>
                                </details>
                            </div>
                        ) : (
                            <OperationFeedback content={error} />
                        ))}
                    {state === "loading" ? (
                        <div className="platform-login-progress" role="status" aria-live="polite">
                            <Spin indicator={<LoadingOutlined spin />} />
                            <span>
                                {initialHostHandoff ? "正在验证宿主登录身份" : "正在检查登录状态"}
                            </span>
                        </div>
                    ) : state === "choice" && handoff ? (
                        <Space vertical style={{ width: "100%" }}>
                            <div className="platform-login-identities" aria-label="可用登录身份">
                                <div className="platform-login-identity-row">
                                    <span
                                        className="platform-login-identity-avatar is-host"
                                        aria-hidden="true"
                                    >
                                        {handoff.displayName.trim().slice(0, 1).toUpperCase() ||
                                            "U"}
                                    </span>
                                    <div className="platform-login-identity-detail">
                                        <span>业务系统账号</span>
                                        <strong>{handoff.displayName}</strong>
                                    </div>
                                    <span className="platform-login-identity-badge">本次访问</span>
                                </div>
                                <div className="platform-login-identity-row">
                                    <span
                                        className="platform-login-identity-avatar"
                                        aria-hidden="true"
                                    >
                                        {(handoff.currentDisplayName ?? "当前账号")
                                            .trim()
                                            .slice(0, 1)
                                            .toUpperCase()}
                                    </span>
                                    <div className="platform-login-identity-detail">
                                        <span>平台账号</span>
                                        <strong>{handoff.currentDisplayName ?? "当前账号"}</strong>
                                    </div>
                                    <span className="platform-login-identity-status">已登录</span>
                                </div>
                            </div>
                            <AssistantButton
                                className="platform-login-submit"
                                size="lg"
                                disabled={busy}
                                onClick={() => finishHandoff("switch")}
                            >
                                {busy && (
                                    <LoadingOutlined
                                        spin
                                        data-icon="inline-start"
                                        aria-hidden="true"
                                    />
                                )}
                                使用业务账号进入
                            </AssistantButton>
                            <AssistantButton
                                className="platform-login-submit"
                                variant="outline"
                                size="lg"
                                disabled={busy}
                                onClick={usePlatformAccount}
                            >
                                继续使用当前平台账号
                            </AssistantButton>
                            {handoff.canLink && (
                                <Popconfirm
                                    title="关联到当前平台账号？"
                                    description="今后可通过此宿主身份直接登录当前账号。账号历史与 MCP 绑定不会合并。"
                                    onConfirm={() => finishHandoff("link")}
                                >
                                    <AssistantButton
                                        className="platform-login-submit"
                                        variant="ghost"
                                        size="lg"
                                        disabled={busy}
                                    >
                                        将宿主身份关联到当前账号（可选）
                                    </AssistantButton>
                                </Popconfirm>
                            )}
                        </Space>
                    ) : state === "error" ? (
                        <div className="platform-login-error-actions">
                            <AssistantButton
                                className="platform-login-submit"
                                size="lg"
                                disabled={busy}
                                onClick={() => window.location.reload()}
                            >
                                <ReloadOutlined aria-hidden="true" />
                                重新连接
                            </AssistantButton>
                            <AssistantButton
                                className="platform-login-submit"
                                variant="outline"
                                size="lg"
                                disabled={busy}
                                onClick={usePlatformAccount}
                            >
                                {busy && (
                                    <LoadingOutlined
                                        spin
                                        data-icon="inline-start"
                                        aria-hidden="true"
                                    />
                                )}
                                使用平台账号登录
                            </AssistantButton>
                        </div>
                    ) : (
                        <>
                            <Form
                                form={form}
                                className="platform-login-form"
                                layout="vertical"
                                requiredMark={false}
                                onFinish={(values) => {
                                    setBusy(true);
                                    setError(undefined);
                                    void accountRequest("login", {
                                        method: "POST",
                                        body: JSON.stringify(values),
                                    })
                                        .then(() => accountRequest<PlatformUser>("session"))
                                        .then((value) => {
                                            form.resetFields();
                                            void navigate("/assistant", { replace: true });
                                            setUser(value);
                                            setState("ready");
                                        })
                                        .catch((reason: unknown) => {
                                            setError(
                                                reason instanceof Error
                                                    ? reason.message
                                                    : "登录失败。",
                                            );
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
                                    <AssistantInput
                                        className="platform-login-control"
                                        autoComplete="username"
                                        placeholder="输入你的账号"
                                        maxLength={64}
                                        disabled={busy}
                                    />
                                </Form.Item>
                                <Form.Item
                                    name="password"
                                    label="密码"
                                    rules={[{ required: true, message: "请输入密码" }]}
                                >
                                    <LoginPasswordInput
                                        autoComplete="current-password"
                                        placeholder="输入密码"
                                        maxLength={128}
                                        disabled={busy}
                                    />
                                </Form.Item>
                                <AssistantButton
                                    className="platform-login-submit"
                                    type="submit"
                                    size="lg"
                                    disabled={busy}
                                >
                                    {busy ? (
                                        <LoadingOutlined
                                            spin
                                            data-icon="inline-start"
                                            aria-hidden="true"
                                        />
                                    ) : null}
                                    {busy ? "正在登录" : "登录"}
                                    {!busy && (
                                        <ArrowRightOutlined
                                            data-icon="inline-end"
                                            aria-hidden="true"
                                        />
                                    )}
                                </AssistantButton>
                                <p className="platform-login-help">忘记密码？请联系平台管理员。</p>
                            </Form>
                        </>
                    )}
                </section>
                <p className="platform-login-host-hint">
                    从业务系统进入时，可通过该系统的助手直接访问。
                </p>
            </main>
            <footer className="platform-login-footer">企业智能体平台</footer>
        </div>
    );
}
