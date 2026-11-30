/**
 * assistant-embed 的 Vite 配置：双入口（嵌入页 + assistant-loader.js）、
 * 开发期 loader 路径别名及 API 代理。
 */

import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { createBuildInfo } from "../../deploy/build/build-info.mjs";

/**
 * 开发服务器将 /assistant-loader.js 重写到 host-loader 源码，
 * 与生产构建产物路径保持一致，便于宿主页联调。
 */
function assistantLoaderAlias(): Plugin {
    return {
        name: "assistant-loader-dev-alias",

        configureServer(server) {
            server.middlewares.use((request, _response, next) => {
                if (request.url?.startsWith("/assistant-loader.js") === true) {
                    request.url = request.url.replace(
                        "/assistant-loader.js",
                        "/src/host-loader.ts",
                    );
                }

                next();
            });
        },
    };
}

export default defineConfig(() => {
    const port = Number(process.env["ASSISTANT_EMBED_PORT"] ?? "5315");
    const apiTarget = process.env["ASSISTANT_API_TARGET"] ?? "http://127.0.0.1:3310";
    const hostOrigin = process.env["ASSISTANT_HOST_ORIGIN"] ?? "http://127.0.0.1:5314";

    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
        throw new Error("ASSISTANT_EMBED_PORT must be a valid TCP port.");
    }

    const iframeBridgeSrc = fileURLToPath(
        new URL("../../packages/iframe-bridge/src/index.ts", import.meta.url),
    );
    const assistantUiSrc = fileURLToPath(
        new URL("../../packages/assistant-ui/src/index.ts", import.meta.url),
    );
    const assistantUiStyles = fileURLToPath(
        new URL("../../packages/assistant-ui/src/styles.css", import.meta.url),
    );

    return {
        plugins: [react(), assistantLoaderAlias()],
        define: { "import.meta.env.VITE_BUILD_INFO": JSON.stringify(createBuildInfo()) },
        resolve: {
            alias: [
                { find: "@assistant/assistant-ui/styles.css", replacement: assistantUiStyles },
                { find: "@assistant/assistant-ui", replacement: assistantUiSrc },
                {
                    find: "@assistant/iframe-bridge",
                    replacement: iframeBridgeSrc,
                },
            ],
        },
        server: {
            port,
            strictPort: true,
            // frame-ancestors 限制可被哪些宿主 origin 嵌入本页。
            headers: {
                "Content-Security-Policy": `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; frame-ancestors ${hostOrigin}`,
            },
            proxy: { "/api": { target: apiTarget, changeOrigin: false } },
        },
        build: {
            target: "es2022",
            sourcemap: true,
            rolldownOptions: {
                preserveEntrySignatures: "exports-only",
                input: {
                    main: fileURLToPath(new URL("./index.html", import.meta.url)),
                    "assistant-loader": fileURLToPath(
                        new URL("./src/host-loader.ts", import.meta.url),
                    ),
                },
                output: {
                    entryFileNames: (chunk) =>
                        chunk.name === "assistant-loader"
                            ? "assistant-loader.js"
                            : "assets/[name]-[hash].js",
                },
            },
        },
    };
});
