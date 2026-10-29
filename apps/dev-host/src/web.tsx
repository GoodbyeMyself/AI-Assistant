import "antd/dist/reset.css";
import "@assistant/assistant-ui/styles.css";
import "@dev-host/web-styles";
import { App } from "@dev-host/web-app";
import { AssistantXProvider } from "@assistant/assistant-ui";
import { ConfigProvider } from "antd";
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { normalizeToken } from "./token.js";
import { readFrameMessage } from "./frame-message.js";

function WebPreview() {
  const [token, setToken] = useState("");
  const getAccessCredential = useCallback(() => token, [token]);
  useEffect(() => {
    if (!import.meta.env.DEV || window.parent === window) return;
    const channel = new URLSearchParams(location.search).get("channel");
    if (!channel) return;
    const receive = (event: MessageEvent<unknown>) => {
      const value = readFrameMessage(
        event,
        location.origin,
        window.parent,
        channel,
        "dev-host:credential",
      );
      if (!value || typeof value.token !== "string") return;
      try {
        setToken(normalizeToken(value.token));
      } catch {
        setToken("");
      }
    };
    window.addEventListener("message", receive);
    window.parent.postMessage({ type: "dev-host:credential-request", channel }, location.origin);
    return () => window.removeEventListener("message", receive);
  }, []);
  if (!import.meta.env.DEV || !token) return <p>请从 dev-host 配置 Token 并打开独立 Web。</p>;
  return (
    <ConfigProvider theme={{ token: { colorPrimary: "#1677ff", borderRadius: 6 } }}>
      <AssistantXProvider>
        <MemoryRouter>
          <div className="assistant-web-root">
            <App getAccessCredential={getAccessCredential} />
          </div>
        </MemoryRouter>
      </AssistantXProvider>
    </ConfigProvider>
  );
}
const root = document.getElementById("root");
if (!root) throw new Error("Missing root element.");
createRoot(root).render(<WebPreview />);
