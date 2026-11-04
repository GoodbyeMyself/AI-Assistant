/** vite.config模块，负责 apps/dev-host 下的实现。 */

import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import { createBuildInfo } from "../../deploy/build-info.mjs";

/** 提供repo路径。 */
const repoPath = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, repoPath(""), "");
    const target =
        process.env["ASSISTANT_API_TARGET"] ??
        env["ASSISTANT_API_TARGET"] ??
        "http://127.0.0.1:3411";
    const upstream = new URL(target);
    if (
        !/^https?:$/.test(upstream.protocol) ||
        upstream.username ||
        upstream.password ||
        upstream.search ||
        upstream.hash
    ) {
        throw new Error(
            "ASSISTANT_API_TARGET must be an HTTP(S) backend URL without credentials, query or fragment.",
        );
    }
    const port = Number(process.env["ASSISTANT_DEV_HOST_PORT"] ?? "5314");
    if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error("Invalid dev-host port.");
    return {
        plugins: [react()],
        resolve: {
            dedupe: ["react", "react-dom"],
            alias: [
                {
                    find: "@dev-host/embed-entry",
                    replacement: repoPath("apps/assistant-embed/src/main.tsx"),
                },
                {
                    find: "@dev-host/web-app",
                    replacement: repoPath("apps/assistant-web/src/app/App.tsx"),
                },
                {
                    find: "@assistant/assistant-transport",
                    replacement: repoPath("packages/assistant-transport/src/index.ts"),
                },
                {
                    find: "@assistant/contracts",
                    replacement: repoPath("packages/contracts/src/index.ts"),
                },
                {
                    find: "@dev-host/web-styles",
                    replacement: repoPath("apps/assistant-web/src/styles/app.css"),
                },
                ...["assistant-ui", "assistant-sdk"].flatMap((name) => [
                    {
                        find: `@assistant/${name}/styles.css`,
                        replacement: repoPath(`packages/${name}/src/styles.css`),
                    },
                    {
                        find: `@assistant/${name}`,
                        replacement: repoPath(
                            `packages/${name}/src/index.${name === "assistant-sdk" ? "tsx" : "ts"}`,
                        ),
                    },
                ]),
                {
                    find: "@assistant/iframe-bridge",
                    replacement: repoPath("packages/iframe-bridge/src/index.ts"),
                },
            ],
        },
        define: {
            "import.meta.env.VITE_BUILD_INFO": JSON.stringify(createBuildInfo()),
            "import.meta.env.VITE_DEV_HOST_BACKEND": JSON.stringify(upstream.href),
        },
        server: {
            host: "127.0.0.1",
            port,
            strictPort: true,
            allowedHosts: ["127.0.0.1", "localhost"],
            proxy: {
                // Keep the browser Origin: embed ticket exchange binds to this exact origin.
                "/api": { target: upstream.href, changeOrigin: false, followRedirects: false },
            },
            headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
        },
        build: {
            target: "es2022",
            rolldownOptions: {
                input: {
                    host: fileURLToPath(new URL("index.html", import.meta.url)),
                    embed: fileURLToPath(new URL("embed.html", import.meta.url)),
                    web: fileURLToPath(new URL("web.html", import.meta.url)),
                },
            },
        },
    };
});
