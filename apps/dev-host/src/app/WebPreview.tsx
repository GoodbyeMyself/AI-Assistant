/**
 * 独立 Web 预览页：嵌在 DevHost iframe 内时，向父页请求 Token 并渲染 assistant-web App。
 */

import { App } from "@dev-host/web-app";
import { AssistantXProvider } from "@assistant/assistant-ui";
import { ConfigProvider } from "antd";
import { useCallback, useEffect, useState } from "react";

import { MemoryRouter } from "react-router-dom";
import { normalizeToken } from "../auth/token.js";
import { readFrameMessage } from "../bridge/frame-message.js";

export function WebPreview() {
    const [token, setToken] = useState("");
    const getAccessCredential = useCallback(() => token, [token]);

    useEffect(() => {
        if (!import.meta.env.DEV || window.parent === window) {
            return;
        }

        const channel = new URLSearchParams(location.search).get("channel");
        if (!channel) {
            return;
        }

        // 监听父页下发的 credential；挂载后立即 request，完成 dev-host 与 web 帧的握手。
        const receive = (event: MessageEvent<unknown>) => {
            const value = readFrameMessage(
                event,
                location.origin,
                window.parent,
                channel,
                "dev-host:credential",
            );

            if (!value || typeof value.token !== "string") {
                return;
            }

            try {
                setToken(normalizeToken(value.token));
            } catch {
                setToken("");
            }
        };

        window.addEventListener("message", receive);
        window.parent.postMessage(
            { type: "dev-host:credential-request", channel },
            location.origin,
        );

        return () => window.removeEventListener("message", receive);
    }, []);

    if (!import.meta.env.DEV || !token) {
        return <p>请从 dev-host 配置 Token 并打开独立 Web。</p>;
    }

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
