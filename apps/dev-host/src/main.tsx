/**
 * dev-host 主入口（index.html）：挂载本地调试台 DevHost，并注入与助手一致的 Ant Design 主题。
 */

import "antd/dist/reset.css";
import "@assistant/assistant-ui/styles.css";
import "./styles/app.css";

import { ConfigProvider } from "antd";
import { createRoot } from "react-dom/client";
import { DevHost } from "./app/DevHost.js";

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
