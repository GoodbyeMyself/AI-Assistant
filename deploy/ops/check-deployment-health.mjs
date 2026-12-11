/** 只读检查平台 Docker 服务、HTTP 端点和匿名访问拒绝。 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const containers = execFileSync(
    "docker",
    [
        "ps",
        "--format",
        '{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.compose.service"}}',
    ],
    { encoding: "utf8" },
)
    .trim()
    .split(/\r?\n/);
for (const expected of [
    "assistant-agents|postgres",
    "assistant-agents|agent-server",
    "assistant-agents|assistant-web",
    "assistant-agents|assistant-embed",
])
    assert.ok(containers.includes(expected), `Missing running service: ${expected}`);
for (const url of [
    "http://127.0.0.1:8080",
    "http://127.0.0.1:5511",
    "http://127.0.0.1:3411/api/v1/openapi.json",
]) {
    const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: "error" });
    assert.equal(response.ok, true, `Unhealthy endpoint: ${url}`);
    await response.body?.cancel();
}
const unauthenticated = await fetch("http://127.0.0.1:3411/api/v1/sessions", {
    signal: AbortSignal.timeout(10000),
    redirect: "error",
});
assert.equal(unauthenticated.status, 401);
if (
    containers.includes("assistant-agents|integration-runner") ||
    existsSync(new URL("../../.data/integrations/runner-compose.env", import.meta.url))
) {
    assert.ok(
        containers.includes("assistant-agents|integration-runner"),
        "Missing running service: assistant-agents|integration-runner",
    );
    const probe = readFileSync(new URL("./check-integration-runner.mjs", import.meta.url));
    execFileSync(
        "docker",
        ["exec", "-i", "assistant-agents-agent-server-1", "node", "--input-type=module", "-"],
        { input: probe, stdio: ["pipe", "inherit", "inherit"], timeout: 10000 },
    );
}
console.log(
    "Independent platform services and unauthenticated rejection verified. External MCP availability is not a deployment gate.",
);
