/** 独立 Web Shell 入口：挂载全局主题、Ant Design X 与客户端路由。 */

import "antd/dist/reset.css";
import "@assistant/assistant-ui/styles.css";
import "./styles/app.css";

import {
    ASSISTANT_OVERLAY_Z_INDEX,
    DEFAULT_ASSISTANT_COLOR_PRIMARY,
} from "@assistant/assistant-ui";
import { XProvider } from "@ant-design/x";
import { App as AntdApp, ConfigProvider } from "antd";
import type { CSSProperties } from "react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { App } from "./app/App.js";
import { assistantAppName } from "./config/brand.js";

document.title = assistantAppName;

console.log("[assistant-web] 构建信息", import.meta.env["VITE_BUILD_INFO"]);

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <ConfigProvider
            theme={{
                token: {
                    colorPrimary: DEFAULT_ASSISTANT_COLOR_PRIMARY,
                    colorText: "#1f2937",
                    borderRadius: 6,
                    fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
                    zIndexPopupBase: ASSISTANT_OVERLAY_Z_INDEX,
                },
            }}
        >
            <div
                className="assistant-web-root"
                style={{ "--assistant-brand": DEFAULT_ASSISTANT_COLOR_PRIMARY } as CSSProperties}
            >
                <BrowserRouter>
                    {/* 消息容器继承路由上下文，浮动消息中的详情链接才能正常跳转。 */}
                    <AntdApp component={false} message={{ top: 24, duration: 4, maxCount: 3 }}>
                        <XProvider>
                            <App />
                        </XProvider>
                    </AntdApp>
                </BrowserRouter>
            </div>
        </ConfigProvider>
    </StrictMode>,
);
