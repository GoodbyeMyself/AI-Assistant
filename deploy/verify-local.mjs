// Read-only deployment health checks; never uses Mock identities or model keys.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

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
console.log(
    "Independent platform services and unauthenticated rejection verified. External MCP availability is not a deployment gate.",
);
