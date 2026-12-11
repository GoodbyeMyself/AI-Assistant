// 使用实际 Electron 二进制验证正式主进程，隔离临时数据与本机 HTTP Fixture。
import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const require = createRequire(
    new URL("../../apps/assistant-desktop/package.json", import.meta.url),
);
test("实际 Electron 配置 IPC、远程隔离、导航与 Blob 下载", { timeout: 45_000 }, async () => {
    const screenshots = fileURLToPath(new URL("../../test-results/desktop/", import.meta.url));
    await mkdir(screenshots, { recursive: true });
    const directory = await mkdtemp(join(tmpdir(), "assistant-desktop-test-"));
    const server = createServer((_request, response) => {
        response.writeHead(_request.url === "/broken" ? 503 : 200, {
            "content-type": "text/html; charset=utf-8",
        });
        response.end(
            '<!doctype html><title>Desktop fixture</title><main class="codex-workspace assistant-workspace"><aside class="assistant-conversations">Fixture history</aside><section>Isolated test page</section></main>',
        );
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const env = { ...process.env, DESKTOP_TEST_DATA: directory, DESKTOP_TEST_ORIGIN: origin };
    env.DESKTOP_TEST_SCREENSHOT = join(screenshots, "settings.png");
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ASSISTANT_DESKTOP_URL;
    let child;
    try {
        const result = await new Promise((resolve, reject) => {
            child = spawn(
                require("electron"),
                [fileURLToPath(new URL("./electron-fixture.mjs", import.meta.url))],
                { env },
            );
            let output = "";
            const timer = setTimeout(() => {
                child.kill();
                reject(new Error(`Electron timeout: ${output}`));
            }, 35_000);
            child.stdout.on("data", (data) => {
                output += data;
            });
            child.stderr.on("data", (data) => {
                output += data;
            });
            child.once("error", (error) => {
                clearTimeout(timer);
                reject(error);
            });
            child.once("close", (code) => {
                clearTimeout(timer);
                resolve({ code, output });
            });
        });
        assert.equal(result.code, 0, result.output);
        assert.match(result.output, /DESKTOP_FIXTURE_PASS/);
    } finally {
        child?.kill();
        await new Promise((resolve) => server.close(resolve));
        await rm(directory, { recursive: true, force: true });
    }
});
