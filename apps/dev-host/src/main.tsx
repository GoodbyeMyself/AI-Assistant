/** main模块，负责 dev-host/src 下的实现。 */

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
