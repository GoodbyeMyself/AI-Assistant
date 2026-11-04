/** vite.config模块，负责 apps/copilotkit-shell-spike 下的实现。 */

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
    plugins: [react()],
    server: {
        port: 5176,
        proxy: { "/api": { target: "http://127.0.0.1:3000", changeOrigin: true } },
    },
    build: { target: "es2022", sourcemap: true },
});
