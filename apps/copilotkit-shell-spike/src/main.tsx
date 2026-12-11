/**
 * CopilotKit Shell Spike 前端入口。
 * 挂载 React 根节点并加载 CopilotKit v2 全局样式。
 */

import { createRoot } from "react-dom/client";
import "@copilotkit/react-core/v2/styles.css";
import { App } from "./App.js";
import "./app.css";

const root = document.getElementById("root");

if (root === null) throw new Error("Missing #root element");

createRoot(root).render(<App />);
