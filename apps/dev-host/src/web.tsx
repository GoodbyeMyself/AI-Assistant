/** web模块，负责 dev-host/src 下的实现。 */

import "antd/dist/reset.css";
import "@assistant/assistant-ui/styles.css";
import "@dev-host/web-styles";

import { createRoot } from "react-dom/client";
import { WebPreview } from "./app/WebPreview.js";

const root = document.getElementById("root");
if (!root) throw new Error("Missing root element.");
createRoot(root).render(<WebPreview />);
