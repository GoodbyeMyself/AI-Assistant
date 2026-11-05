/**
 * 本地 dev-host 调试台：连接真实后端 Token、切换悬浮助手 / 独立 Web 预览，并编辑下发给助手的页面 Context。
 */

import { defaultDevContext, parseDevContext } from "../context/dev-context.js";
import { mountIframeAssistant, type IframeAssistantHost } from "@assistant/iframe-bridge";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { normalizeToken } from "../auth/token.js";
import { readFrameMessage } from "../bridge/frame-message.js";
import { loadToken, saveToken, removeToken, tokenStorageKey } from "../auth/token-storage.js";

const savedTokenKey = tokenStorageKey(String(import.meta.env["VITE_DEV_HOST_BACKEND"]));
type Connection = { token: string; name: string; isAdmin: boolean; revision: number };
const initialContext = defaultDevContext;

export function DevHost() {
    const [connection, setConnection] = useState<Connection>();
    const [mode, setMode] = useState<"assistant" | "web">(() =>
        new URLSearchParams(location.search).get("view") === "web" ? "web" : "assistant",
    );

    /** 切换预览模式并同步 ?view= 查询参数，便于刷新与分享当前视图。 */
    const navigateMode = (next: "assistant" | "web") => {
        const url = new URL(window.location.href);

        if (url.searchParams.get("view") !== next) {
            url.searchParams.set("view", next);
            window.history.pushState(window.history.state, "", url);
        }

        setMode(next);
    };

    useEffect(() => {
        // 浏览器后退/前进时从 URL 恢复 view，避免 state 与地址栏不一致。
        const restoreMode = () =>
            setMode(
                new URLSearchParams(window.location.search).get("view") === "web"
                    ? "web"
                    : "assistant",
            );

        window.addEventListener("popstate", restoreMode);
        return () => window.removeEventListener("popstate", restoreMode);
    }, []);

    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [contextText, setContextText] = useState(JSON.stringify(initialContext, null, 2));
    const [context, setContext] = useState(initialContext);
    const [events, setEvents] = useState<string[]>([]);
    const [mountRevision, setMountRevision] = useState(0);
    const [tokenInput, setTokenInput] = useState("");
    const requestRef = useRef<AbortController | undefined>(undefined);
    const hostRef = useRef<IframeAssistantHost | undefined>(undefined);
    const webFrameRef = useRef<HTMLIFrameElement>(null);
    const channel = useMemo(() => crypto.randomUUID(), [connection, mountRevision]);
    const contextRef = useRef(context);
    contextRef.current = context;

    const log = useCallback(
        (text: string) =>
            setEvents((previous) =>
                [`${new Date().toLocaleTimeString()}  ${text}`, ...previous].slice(0, 12),
            ),
        [],
    );

    /** 用 Token 调 /api/v1/identity 校验并建立 connection；新请求会取消未完成的校验。 */
    const connect = useCallback(
        async (value: string) => {
            requestRef.current?.abort();
            const abort = new AbortController();
            requestRef.current = abort;
            setError("");
            setPending(true);

            try {
                const token = normalizeToken(value);
                setTokenInput(token);

                const response = await fetch("/api/v1/identity", {
                    headers: { authorization: `Bearer ${token}` },
                    credentials: "omit",
                    redirect: "error",
                    cache: "no-store",
                    signal: abort.signal,
                });

                // 明确拒绝的凭证需清空本地缓存，避免刷新后反复用失效 Token 连接。
                if (response.status === 401 || response.status === 403) {
                    setConnection(undefined);
                    try {
                        removeToken(localStorage, savedTokenKey);
                    } catch {
                        /* 存储不可用时仍保留上方身份错误信息。 */
                    }
                }

                if (!response.ok) {
                    throw new Error(
                        `身份验证失败（HTTP ${response.status}），请检查 Token 和后端地址。`,
                    );
                }

                const identity = (await response.json()) as {
                    displayName?: unknown;
                    isAdmin?: unknown;
                };

                if (
                    typeof identity.displayName !== "string" ||
                    typeof identity.isAdmin !== "boolean"
                ) {
                    throw new Error("后端身份响应格式不匹配。");
                }

                if (abort.signal.aborted) {
                    return;
                }

                setConnection({
                    token,
                    name: identity.displayName,
                    isAdmin: identity.isAdmin,
                    revision: Date.now(),
                });

                try {
                    saveToken(localStorage, savedTokenKey, token);
                } catch {
                    setError("已连接，但浏览器禁止本地存储；刷新后需重新粘贴 Token。");
                }

                log("身份验证通过，已连接真实后端并尝试保存本地 Token");
            } catch (cause) {
                if (!abort.signal.aborted) {
                    setError(cause instanceof Error ? cause.message : "无法连接后端。");
                }
            } finally {
                if (!abort.signal.aborted) {
                    setPending(false);
                }
            }
        },
        [log],
    );

    useEffect(() => {
        if (!import.meta.env.DEV) {
            return;
        }

        try {
            const saved = loadToken(localStorage, savedTokenKey, normalizeToken);
            if (saved) {
                void connect(saved);
            }
        } catch {
            setError("无法读取本地 Token，请手动粘贴并连接。");
        }

        return () => requestRef.current?.abort();
    }, [connect]);

    useEffect(() => {
        if (!import.meta.env.DEV) {
            return;
        }

        // 其他标签页清除或更新 Token 时，本页同步断开或重新 connect。
        const receiveStorage = (event: StorageEvent) => {
            if (
                event.storageArea !== localStorage ||
                (event.key !== savedTokenKey && event.key !== null)
            ) {
                return;
            }

            if (event.newValue === null) {
                requestRef.current?.abort();
                setConnection(undefined);
                setTokenInput("");
                setPending(false);
                setError("");
                log("本地 Token 已在其他标签页清除，当前视图已卸载");
            } else {
                void connect(event.newValue);
            }
        };

        window.addEventListener("storage", receiveStorage);
        return () => window.removeEventListener("storage", receiveStorage);
    }, [connect, log]);

    /** 断开连接、中止进行中的校验，并删除 localStorage 中的 dev-host Token。 */
    function clear() {
        requestRef.current?.abort();
        setConnection(undefined);
        setPending(false);
        setError("");

        try {
            removeToken(localStorage, savedTokenKey);
        } catch {
            setError("浏览器拒绝删除本地 Token，请在站点设置中清除存储。");
        }

        setTokenInput("");
        log("已清除当前凭证并卸载视图；服务端会话未删除");
    }

    useEffect(() => {
        if (!connection || mode !== "assistant") {
            return;
        }

        const host = mountIframeAssistant({
            iframeUrl: new URL("/embed.html", location.origin).href,
            standaloneUrl: new URL("/?view=web", location.origin).href,
            ticketEndpoint: "/api/v1/embed/tickets",
            accessToken: connection.token,
            initialContext: contextRef.current,
            title: "Copilot AI · 本地调试",
            accent: "#1677ff",
            onHostAction: () => log("收到宿主导航请求（仅记录，不自动跳转）"),
        });

        hostRef.current = host;
        host.open();

        return () => {
            host.destroy();
            hostRef.current = undefined;
        };
    }, [connection, mode, mountRevision]);

    useEffect(() => {
        hostRef.current?.updateContext(context);
    }, [context]);

    useEffect(() => {
        if (!connection || mode !== "web") {
            return;
        }

        // web.html 在 sandbox iframe 内无法读 localStorage，通过 channel 握手后回传 Token。
        const receive = (event: MessageEvent<unknown>) => {
            if (
                !readFrameMessage(
                    event,
                    location.origin,
                    webFrameRef.current?.contentWindow,
                    channel,
                    "dev-host:credential-request",
                )
            ) {
                return;
            }

            webFrameRef.current?.contentWindow?.postMessage(
                { type: "dev-host:credential", channel, token: connection.token },
                location.origin,
            );
        };

        window.addEventListener("message", receive);
        return () => window.removeEventListener("message", receive);
    }, [connection, mode, channel]);

    /** 解析调试台 JSON 文本为 Context，规范化后推送给已挂载的 iframe 助手。 */
    function applyContext() {
        try {
            const parsed = parseDevContext(JSON.parse(contextText) as unknown);
            setContext(parsed);
            setContextText(JSON.stringify(parsed, null, 2));
            setError("");
            log("页面 Context 已更新，仅影响后续请求，不改变授权");
        } catch (cause) {
            setError(
                cause instanceof SyntaxError
                    ? "Context 不是有效 JSON。"
                    : cause instanceof Error && cause.message.startsWith("页面 Context")
                      ? cause.message
                      : cause instanceof Error && cause.message.startsWith("对象 Context")
                        ? cause.message
                        : "Context 格式无效，请使用平台支持的 page / object / business / hostActions / metadata 字段。",
            );
        }
    }

    const controls = (
        <section className="dev-inline-settings" aria-label="调试设置">
            <div className="dev-workspace-toolbar">
                <div className="dev-connection-summary">
                    <span
                        className={`dev-status-dot${connection ? "" : " is-offline"}`}
                        aria-hidden="true"
                    />
                    <strong>
                        {pending ? "正在连接…" : connection ? "已连接真实后端" : "连接你的后端"}
                    </strong>
                    <span className="dev-backend-address">
                        {String(import.meta.env["VITE_DEV_HOST_BACKEND"])}
                    </span>
                </div>
                <div className="dev-toolbar-actions">
                    <button
                        type="button"
                        disabled={!connection}
                        onClick={() => setMountRevision((value) => value + 1)}
                    >
                        重新挂载
                    </button>
                </div>
            </div>
            <div className="dev-settings-panel">
                <form
                    className="dev-token-form"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void connect(tokenInput);
                    }}
                >
                    <label htmlFor="dev-token">访问 Token</label>
                    <div className="dev-token-controls">
                        <input
                            value={tokenInput}
                            onChange={(event) => setTokenInput(event.target.value)}
                            id="dev-token"
                            type="password"
                            autoComplete="off"
                            spellCheck={false}
                            maxLength={16400}
                            placeholder={
                                connection
                                    ? "填写新 Token 以更换账号"
                                    : "粘贴 Token 或 Bearer Token"
                            }
                            aria-describedby="token-note"
                        />
                        <button className="dev-primary" disabled={pending} type="submit">
                            {pending ? "验证中…" : connection ? "更新连接" : "验证并连接"}
                        </button>
                        <button type="button" onClick={clear}>
                            清除
                        </button>
                    </div>
                    <p id="token-note" className="dev-hint">
                        仅保存在当前浏览器；清除后删除。
                    </p>
                </form>
                <section className="dev-context-settings">
                    <h3>
                        页面上下文 <span>仅用于悬浮助手</span>
                    </h3>
                    <label htmlFor="dev-context" className="dev-hint">
                        不要填写 Token 或敏感数据。
                    </label>
                    <textarea
                        id="dev-context"
                        value={contextText}
                        onChange={(event) => setContextText(event.target.value)}
                        spellCheck={false}
                    />
                    <div className="dev-buttons">
                        <button type="button" onClick={applyContext}>
                            应用上下文
                        </button>
                    </div>
                </section>
                <section className="dev-events">
                    <h3>交互记录{events.length ? ` · ${events.length}` : ""}</h3>
                    {events.length ? (
                        events.map((item, index) => <p key={index}>{item}</p>)
                    ) : (
                        <p>暂无记录</p>
                    )}
                </section>
            </div>
            {error ? (
                <p className="dev-error" role="alert">
                    {error}
                </p>
            ) : null}
        </section>
    );

    if (!import.meta.env.DEV) {
        return <p>dev-host 仅供本地开发，请使用 pnpm dev:host 启动。</p>;
    }

    return (
        <div className="dev-host">
            <header className="dev-topbar">
                <a href="/" className="dev-brand">
                    <span>D</span>助手调试台
                </a>
                <nav aria-label="调试模式">
                    <button
                        type="button"
                        aria-pressed={mode === "assistant"}
                        onClick={() => navigateMode("assistant")}
                    >
                        悬浮助手
                    </button>
                    <button
                        type="button"
                        aria-pressed={mode === "web"}
                        onClick={() => navigateMode("web")}
                    >
                        独立 Web
                    </button>
                </nav>
                <span className="dev-identity">
                    {connection
                        ? `${connection.name} · ${connection.isAdmin ? "管理员" : "普通用户"}`
                        : "尚未连接"}
                </span>
            </header>
            <div className={`dev-layout${mode === "web" && connection ? " dev-layout--web" : ""}`}>
                <main className={mode === "web" ? "dev-main dev-chat" : "dev-main"}>
                    {mode === "web" && connection ? (
                        <iframe
                            ref={webFrameRef}
                            key={channel}
                            className="dev-web-frame"
                            title="独立 Web 本地调试"
                            src={"/web.html?channel=" + encodeURIComponent(channel)}
                            sandbox="allow-scripts allow-same-origin allow-downloads allow-forms"
                        />
                    ) : (
                        <div className="dev-preview">
                            <span className="dev-eyebrow">
                                LIVE PREVIEW / {mode === "assistant" ? "IFRAME" : "WEB CHAT"}
                            </span>
                            <h2>{connection ? "本地调试工作台" : "连接后开始预览"}</h2>
                            <p>
                                {connection
                                    ? "助手使用本地源码和真实后端。修改聊天组件与样式，保存即可热更新。"
                                    : "在下方填写 Token 并连接，即可预览最新前端。"}
                            </p>
                            {mode === "assistant" ? (
                                controls
                            ) : (
                                <button
                                    className="dev-primary"
                                    type="button"
                                    onClick={() => navigateMode("assistant")}
                                >
                                    前往助手页配置连接
                                </button>
                            )}
                        </div>
                    )}
                </main>
            </div>
        </div>
    );
}
