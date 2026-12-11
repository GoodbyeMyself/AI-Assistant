/** 在独立 Compose 项目中验证 Runner 的挂载、调用与持久化。 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const deployDir = fileURLToPath(new URL("../../deploy", import.meta.url));
const requestSource = `
const { path, input, unauthenticated } = JSON.parse(process.argv[1]);
const response = await fetch(new URL(path, process.env.INTEGRATION_RUNNER_URL), {
    method: input ? "POST" : "GET",
    headers: unauthenticated ? {} : {
        authorization: "Bearer " + process.env.INTEGRATION_RUNNER_TOKEN,
        "content-type": "application/json",
    },
    ...(input ? { body: JSON.stringify(input) } : {}),
    signal: AbortSignal.timeout(40000),
});
console.log(JSON.stringify({ status: response.status, body: await response.json() }));
`;

test(
    "Compose Runner accepts signed packages over its private network and restores state",
    { skip: !process.env.INTEGRATION_DOCKER_TEST, timeout: 180000 },
    async (t) => {
        const root = await mkdtemp(join(tmpdir(), "assistant-runner-compose-"));
        const tools = join(root, "tools");
        const extensions = join(root, "extensions");
        const state = join(root, "state");
        const base = join(root, "compose.yml");
        const project = "assistant-runner-test-" + randomBytes(6).toString("hex");
        const { privateKey, publicKey } = generateKeyPairSync("ed25519");
        const env = {
            ...process.env,
            IMAGE_TAG: project,
            INTEGRATION_TOOL_HOST_DIR: tools,
            INTEGRATION_EXTENSION_HOST_DIR: extensions,
            INTEGRATION_STATE_HOST_DIR: state,
            INTEGRATION_RUNNER_TOKEN: randomBytes(24).toString("hex"),
            INTEGRATION_TRUST: JSON.stringify({
                fixture: publicKey.export({ type: "spki", format: "pem" }),
            }),
        };

        /** 使用独立项目及与线上相同的 Runner 覆盖文件。 */
        function compose(...args) {
            return execFileSync(
                "docker",
                [
                    "compose",
                    "--project-name",
                    project,
                    "--project-directory",
                    deployDir,
                    "-f",
                    base,
                    "-f",
                    join(deployDir, "compose", "docker-compose.runner.yml"),
                    ...args,
                ],
                { env, encoding: "utf8", timeout: 120000, windowsHide: true },
            ).trim();
        }

        /** 模拟 Agent Server 从实际私有网络发起请求。 */
        function request(path, input, unauthenticated = false) {
            return JSON.parse(
                compose(
                    "exec",
                    "-T",
                    "agent-server",
                    "node",
                    "--input-type=module",
                    "-e",
                    requestSource,
                    JSON.stringify({ path, input, unauthenticated }),
                ),
            );
        }

        /** 生成测试发布者签名的独立制品。 */
        async function publish(kind, id, action, code, directory) {
            const manifest = Buffer.from(
                JSON.stringify({
                    protocol: 1,
                    kind,
                    id,
                    version: "1.0.0",
                    name: id,
                    description: "Test package",
                    actions: [{ id: action, name: action, description: "Test action" }],
                    code,
                }),
            );
            await writeFile(
                join(directory, id + "." + kind + "pkg.json"),
                JSON.stringify({
                    keyId: "fixture",
                    manifest: manifest.toString("base64"),
                    signature: sign(null, manifest, privateKey).toString("base64"),
                }),
            );
        }

        await Promise.all([tools, extensions, state].map((path) => mkdir(path)));
        await writeFile(
            base,
            `
services:
  agent-server:
    image: node:22-bookworm-slim
    command: ["node", "-e", "setInterval(() => {}, 1000)"]
`,
        );
        t.after(async () => {
            compose("down", "--remove-orphans");
            await rm(root, { recursive: true, force: true });
        });
        await publish(
            "tool",
            "text-test",
            "trim",
            'import { existsSync } from "node:fs"; export function run(action, { text }) { return { text: text.trim(), socket: existsSync("/var/run/docker.sock"), token: Boolean(process.env.INTEGRATION_RUNNER_TOKEN) }; }',
            tools,
        );
        await publish(
            "extension",
            "alert-test",
            "callback",
            'export function run(action, { text }) { return { message: "Alert: " + text }; }',
            extensions,
        );

        const configuration = JSON.parse(compose("config", "--format", "json"));
        const runner = configuration.services["integration-runner"];
        assert.ok(!runner.ports?.length);
        assert.equal(configuration.networks["runner-internal"].internal, true);
        assert.equal(configuration.services["agent-server"].volumes?.length ?? 0, 0);
        assert.deepEqual(
            runner.volumes
                .filter(({ target }) => target.startsWith("/opt/assistant/integrations/"))
                .map(({ read_only }) => read_only),
            [true, true],
        );
        compose("up", "-d", "--build", "--wait", "agent-server");
        assert.equal(request("/catalog", undefined, true).status, 401);
        const catalog = request("/catalog").body;
        assert.deepEqual(catalog.available.map(({ id }) => id).sort(), ["alert-test", "text-test"]);
        for (const [revision, { id, kind, digest }] of catalog.available.entries()) {
            assert.equal(
                request("/change", {
                    id,
                    kind,
                    digest,
                    revision,
                    action: "install",
                    actor: "fixture",
                }).status,
                200,
            );
        }
        const toolDigest = catalog.available.find(({ id }) => id === "text-test").digest;
        assert.deepEqual(
            request("/invoke", {
                id: "text-test",
                kind: "tool",
                digest: toolDigest,
                action: "trim",
                text: " hi ",
            }).body,
            {
                text: "hi",
                socket: false,
                token: false,
            },
        );
        assert.deepEqual(
            request("/invoke", {
                id: "alert-test",
                kind: "extension",
                action: "callback",
                text: "test",
            }).body,
            {
                message: "Alert: test",
            },
        );
        assert.equal(JSON.parse(await readFile(join(state, "state.json"), "utf8")).revision, 2);
        compose("up", "-d", "--no-deps", "--force-recreate", "--wait", "integration-runner");
        const recovered = request("/catalog").body;
        assert.equal(recovered.revision, 2);
        assert.equal(recovered.installed.length, 2);
    },
);
