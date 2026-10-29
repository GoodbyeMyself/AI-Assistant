import "antd/dist/reset.css";
import "@assistant/assistant-ui/styles.css";
import "./styles.css";

import { defaultDevContext, parseDevContext } from "./dev-context.js";
import { mountIframeAssistant, type IframeAssistantHost } from "@assistant/iframe-bridge";
import { ConfigProvider } from "antd";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { normalizeToken } from "./token.js";
import { readFrameMessage } from "./frame-message.js";
import { loadToken, saveToken, removeToken, tokenStorageKey } from "./token-storage.js";

const savedTokenKey = tokenStorageKey(String(import.meta.env["VITE_DEV_HOST_BACKEND"]));

type Connection = { token: string; name: string; isAdmin: boolean; revision: number };
const initialContext = defaultDevContext;

function DevHost() {
  const [connection, setConnection] = useState<Connection>();
  const [mode, setMode] = useState<"assistant" | "web">(() =>
    new URLSearchParams(location.search).get("view") === "web" ? "web" : "assistant",
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [contextText, setContextText] = useState(JSON.stringify(initialContext, null, 2));
  const [context, setContext] = useState(initialContext);
  const [events, setEvents] = useState<string[]>([]);
  const [mountRevision, setMountRevision] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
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

  const connect = useCallback(
    async (value: string) => {
      requestRef.current?.abort();
      const abort = new AbortController();
      requestRef.current = abort;
      setError("");
      setPending(true);
      try {
        const token = normalizeToken(value);
        if (inputRef.current) inputRef.current.value = "";
        const response = await fetch("/api/v1/identity", {
          headers: { authorization: `Bearer ${token}` },
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          signal: abort.signal,
        });
        if (response.status === 401 || response.status === 403) {
          setConnection(undefined);
          try {
            removeToken(localStorage, savedTokenKey);
          } catch {
            /* Preserve the identity error if browser storage is unavailable. */
          }
        }
        if (!response.ok)
          throw new Error(`身份验证失败（HTTP ${response.status}），请检查 Token 和后端地址。`);
        const identity = (await response.json()) as { displayName?: unknown; isAdmin?: unknown };
        if (typeof identity.displayName !== "string" || typeof identity.isAdmin !== "boolean")
          throw new Error("后端身份响应格式不匹配。");
        if (abort.signal.aborted) return;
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
        if (!abort.signal.aborted)
          setError(cause instanceof Error ? cause.message : "无法连接后端。");
      } finally {
        if (!abort.signal.aborted) setPending(false);
      }
    },
    [log],
  );

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    try {
      const saved = loadToken(localStorage, savedTokenKey, normalizeToken);
      if (saved) void connect(saved);
    } catch {
      setError("无法读取本地 Token，请手动粘贴并连接。");
    }
    return () => requestRef.current?.abort();
  }, [connect]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const receiveStorage = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || (event.key !== savedTokenKey && event.key !== null))
        return;
      if (event.newValue === null) {
        requestRef.current?.abort();
        setConnection(undefined);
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
    if (inputRef.current) inputRef.current.value = "";
    log("已清除当前凭证并卸载视图；服务端会话未删除");
  }

  useEffect(() => {
    if (!connection || mode !== "assistant") return;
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
    if (!connection || mode !== "web") return;
    const receive = (event: MessageEvent<unknown>) => {
      if (
        !readFrameMessage(
          event,
          location.origin,
          webFrameRef.current?.contentWindow,
          channel,
          "dev-host:credential-request",
        )
      )
        return;
      webFrameRef.current?.contentWindow?.postMessage(
        { type: "dev-host:credential", channel, token: connection.token },
        location.origin,
      );
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [connection, mode, channel]);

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

  if (!import.meta.env.DEV) return <p>dev-host 仅供本地开发，请使用 pnpm dev:host 启动。</p>;

  return (
    <div className="dev-host">
      <header className="dev-topbar">
        <a href="/" className="dev-brand">
          <span>D</span>助手调试台 <small>LOCAL</small>
        </a>
        <nav aria-label="调试模式">
          <button
            type="button"
            aria-pressed={mode === "assistant"}
            onClick={() => setMode("assistant")}
          >
            悬浮助手
          </button>
          <button type="button" aria-pressed={mode === "web"} onClick={() => setMode("web")}>
            独立 Web
          </button>
        </nav>
        <span className="dev-identity">
          {connection
            ? `${connection.name} · ${connection.isAdmin ? "管理员" : "普通用户"}`
            : "尚未连接"}
        </span>
      </header>
      <div className="dev-layout">
        <aside className="dev-controls" aria-label="连接与上下文设置">
          <span className="dev-eyebrow">CONNECTION</span>
          <h1>连接真实后端</h1>
          <p className="dev-hint">{String(import.meta.env["VITE_DEV_HOST_BACKEND"])}</p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void connect(inputRef.current?.value ?? "");
            }}
          >
            <label htmlFor="dev-token">访问 Token</label>
            <input
              ref={inputRef}
              id="dev-token"
              type="password"
              autoComplete="off"
              spellCheck={false}
              maxLength={16400}
              placeholder="粘贴 Token 或 Bearer Token"
              aria-describedby="token-note"
            />
            <p id="token-note" className="dev-hint">
              保存到当前浏览器的本地存储，刷新或打开独立助手后自动验证。仅用于本地调试；点击“清除”删除。
            </p>
            <div className="dev-buttons">
              <button className="dev-primary" disabled={pending} type="submit">
                {pending ? "验证中…" : "验证并连接"}
              </button>
              <button type="button" onClick={clear}>
                清除
              </button>
            </div>
          </form>
          {error ? (
            <p className="dev-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="dev-divider" />
          <label htmlFor="dev-context">页面 Context</label>
          <p className="dev-hint">
            用于悬浮助手的页面背景，不授予业务权限。不要填写 Token 或敏感数据。
          </p>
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
            <button
              type="button"
              disabled={!connection}
              onClick={() => setMountRevision((value) => value + 1)}
            >
              重新挂载
            </button>
          </div>
          <details className="dev-events">
            <summary>交互记录</summary>
            {events.length ? (
              events.map((item, index) => <p key={index}>{item}</p>)
            ) : (
              <p>等待操作</p>
            )}
          </details>
        </aside>
        <main className={mode === "web" ? "dev-main dev-chat" : "dev-main"}>
          {mode === "web" && connection ? (
            <iframe
              ref={webFrameRef}
              key={channel}
              className="dev-web-frame"
              title="独立 Web 本地调试"
              src={"/web.html?channel=" + encodeURIComponent(channel)}
              sandbox="allow-scripts allow-same-origin allow-downloads"
            />
          ) : (
            <div className="dev-preview">
              <span className="dev-eyebrow">
                LIVE PREVIEW / {mode === "assistant" ? "IFRAME" : "WEB CHAT"}
              </span>
              <h2>{connection ? "在真实会话中打磨每个细节" : "粘贴 Token，开始本地调试"}</h2>
              <p>
                {connection
                  ? "助手使用本地源码和真实后端。修改聊天组件与样式，保存即可热更新。"
                  : "无需启动业务系统、模拟登录或重复部署。先在左侧验证身份，再打开会话。"}
              </p>
              <section className="dev-preview-card">
                <span className="dev-status-dot" />
                <strong>{connection ? "真实后端已连接" : "等待身份验证"}</strong>
                <p>当前页面：{context.page?.title ?? "未设置"}</p>
                <code>{context.page?.route ?? "/"}</code>
              </section>
              <div className="dev-preview-notes">
                <p>01 / 本地壳只模拟页面布局与上下文</p>
                <p>02 / 会话、模型、工具调用均来自实际后端</p>
                <p>03 / 写操作沿用平台审批与原业务权限</p>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing root element.");
createRoot(root).render(
  <ConfigProvider
    theme={{
      token: {
        colorPrimary: "#1677ff",
        fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
      },
    }}
  >
    <DevHost />
  </ConfigProvider>,
);
