/**
 * CopilotKit Shell Spike 的 Vite 配置。
 * 开发期将 /api 代理至本地 agent-server，避免浏览器跨域并复用平台 REST。
 */

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
    plugins: [react()],

    // 固定 5176，与主 Web Shell 默认端口错开；API 统一走 127.0.0.1:3000。
    server: {
        port: 5176,
        proxy: { "/api": { target: "http://127.0.0.1:3000", changeOrigin: true } },
    },

    build: { target: "es2022", sourcemap: true },
});
