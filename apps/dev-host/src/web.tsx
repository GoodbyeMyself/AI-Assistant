/**
 * 独立 Web 预览入口（web.html）：在 iframe 内加载 assistant-web，凭证由父页 postMessage 下发。
 */

import "antd/dist/reset.css";
import "@assistant/assistant-ui/styles.css";
import "@dev-host/web-styles";

import { createRoot } from "react-dom/client";
import { WebPreview } from "./app/WebPreview.js";

const root = document.getElementById("root");
if (!root) throw new Error("Missing root element.");
createRoot(root).render(<WebPreview />);
