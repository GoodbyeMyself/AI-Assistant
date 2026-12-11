/**
 * dev:host 启动脚本：并行监听 assistant-ui 样式产物，再启动 Vite 开发服务器（不拉起本地 agent-server）。
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const cli = resolve(dirname(require.resolve("@tailwindcss/cli/package.json")), "dist/index.mjs");
const ui = resolve(here, "../../packages/assistant-ui");
const watcher = spawn(
    process.execPath,
    [cli, "-i", "src/styles/ai-elements.css", "-o", "dist/ai-elements.css", "--watch"],
    { cwd: ui, stdio: "inherit", windowsHide: true },
);
let server;
let stopping = false;

/** 终止 Tailwind watch 与 Vite，避免重复调用 exit。 */
async function stop(code = 0) {
    if (stopping) {
        return;
    }

    stopping = true;
    watcher.kill();
    await server?.close();
    process.exitCode = code;
}

watcher.on("error", () => {
    console.error("样式监听启动失败，请先执行 pnpm install。");
    void stop(1);
});

watcher.on("exit", (code) => {
    if (!stopping) {
        console.error("样式监听已停止。");
        void stop(code || 1);
    }
});

process.on("SIGINT", () => {
    void stop();
});

process.on("SIGTERM", () => {
    void stop();
});

try {
    // Tailwind 首次编译可能晚于进程启动，轮询 dist 再开 Vite，避免缺样式白屏。
    for (let attempt = 0; !existsSync(resolve(ui, "dist/ai-elements.css")); attempt++) {
        if (stopping) {
            break;
        }

        if (attempt > 150) {
            throw new Error("等待初始样式生成超时。");
        }

        await delay(100);
    }

    if (!stopping) {
        server = await createServer({ root: here });
        await server.listen();
        server.printUrls();
        console.log(
            "前端直接读取当前仓库源码并热更新；/api 使用 ASSISTANT_API_TARGET 指定的已部署后端，不启动本地后端。",
        );
        console.log("打开页面，粘贴真实 Token 并验证；无需启动 Governance、dev:web 或 dev:embed。");
    }
} catch (error) {
    console.error(error instanceof Error ? error.message : "本地调试服务启动失败。");
    await stop(1);
}
