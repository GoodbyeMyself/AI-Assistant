/** 使用真实 Docker 和测试身份验证独立集成生命周期。 */
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID, sign, createHash } from "node:crypto";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { AIMessage, AIMessageChunk, ToolMessage } from "@langchain/core/messages";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { IntegrationClient } from "../../apps/agent-server/dist/modules/integrations/client.js";
import { createAgentApplication } from "../../apps/agent-server/dist/composition/create-application.js";

const admin = {
    id: "integration-admin",
    tenantId: "test",
    displayName: "Test",
    authorizationRef: "test",
    permissionScopes: ["platform:admin"],
    authorizedObjectIds: [],
};
const user = { ...admin, id: "integration-user", permissionScopes: [] };
const iconPng =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG1sAAAAASUVORK5CYII=";
const runnerPath = fileURLToPath(
    new URL("../../deploy/ops/integration-runner.mjs", import.meta.url),
);

/** 使用与平台工具专项相同的流式契约，收到工具结果后结束。 */
class IntegrationTestModel extends BaseChatModel {
    /** 提供确定的测试模型预算。 */
    invocationParams() {
        return { max_tokens: 2048 };
    }

    /** 标记测试模型类型。 */
    _llmType() {
        return "platform-integration-test";
    }

    /** 模拟支持工具的模型绑定。 */
    bindTools() {
        return this;
    }

    /** 首次请求调用已安装工具，收到结果后返回最终消息。 */
    response(messages) {
        return messages.some(
            (message) => ToolMessage.isInstance(message) && message.name === this.toolName,
        )
            ? new AIMessage("已处理测试消息")
            : new AIMessage({
                  content: "",
                  tool_calls: [
                      {
                          id: "use-installed-tool",
                          name: this.toolName,
                          args: { text: "  via agent  " },
                          type: "tool_call",
                      },
                  ],
              });
    }

    /** 提供普通模型响应。 */
    async _generate(messages) {
        const message = this.response(messages);
        return { generations: [{ message, text: message.text }] };
    }

    /** 提供活动工具调用与最终消息的流式输出。 */
    async *_streamResponseChunks(messages) {
        const message = this.response(messages);
        yield new ChatGenerationChunk({
            message: new AIMessageChunk({
                content: message.content,
                tool_calls: message.tool_calls,
            }),
            text: message.text,
        });
    }
}

/** 启动不接触业务数据或正式签名密钥的运行服务。 */
async function startRunner(env) {
    const child = spawn(process.execPath, [runnerPath], {
        env: { ...process.env, ...env },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
    });
    const exited = once(child, "exit");
    let errors = "";
    child.stderr.on("data", (chunk) => {
        errors += chunk;
    });
    const lines = createInterface({ input: child.stdout });
    const line = await Promise.race([
        once(lines, "line"),
        exited.then(() => {
            throw new Error(errors);
        }),
    ]);
    const port = Number(String(line[0]).match(/ready on (\d+)/)?.[1]);
    assert.ok(port > 0, line);
    const endpoint = new URL("http://127.0.0.1:" + port);
    return {
        endpoint,
        async close() {
            if (child.exitCode === null && child.signalCode === null) child.kill();
            await exited;
        },
    };
}

test(
    "real containers: signed install, authenticated callback and persistent lifecycle",
    {
        skip: !process.env.INTEGRATION_DOCKER_TEST,
        timeout: 180000,
    },
    async (t) => {
        const root = await mkdtemp(join(tmpdir(), "integration-docker-test-"));
        const dirs = { tool: join(root, "tools"), extension: join(root, "extensions") };
        await Promise.all(Object.values(dirs).map((path) => mkdir(path)));
        const { privateKey, publicKey } = generateKeyPairSync("ed25519");
        const token = randomBytes(24).toString("hex");
        const env = {
            INTEGRATION_RUNNER_PORT: "0",
            INTEGRATION_RUNNER_TOKEN: token,
            INTEGRATION_TOOL_DIR: dirs.tool,
            INTEGRATION_EXTENSION_DIR: dirs.extension,
            INTEGRATION_STATE_FILE: join(root, "state.json"),
            INTEGRATION_TRUST: JSON.stringify({
                test: publicKey.export({ type: "spki", format: "pem" }),
            }),
        };
        let runner = await startRunner(env);
        let app;
        t.after(async () => {
            await app?.dispose();
            await runner.close();
            await rm(root, { recursive: true, force: true });
        });

        /** 签发隔离测试制品和一份被篡改的候选。 */
        async function publish(kind, id, version, code, options = {}) {
            const action = kind === "tool" ? "normalize" : "callback";
            const payload = Buffer.from(
                JSON.stringify({
                    protocol: 1,
                    kind,
                    id,
                    version,
                    name: id,
                    description: "Integration test",
                    ...options.display,
                    actions: [{ id: action, name: action, description: "Test invocation" }],
                    code,
                }),
            );
            const signature = sign(null, payload, privateKey);
            if (options.tamper) signature[0] ^= 1;
            const bytes = JSON.stringify({
                keyId: "test",
                manifest: payload.toString("base64"),
                signature: signature.toString("base64"),
            });
            const path = join(dirs[kind], id + "-" + version + "." + kind + "pkg.json");
            await writeFile(path, bytes);
            return { id, kind, path, digest: createHash("sha256").update(bytes).digest("hex") };
        }

        const toolPkg = await publish(
            "tool",
            "test-text",
            "1.0.0",
            "export function run(action, {text}) { return { text: text.trim() } }",
            { display: { iconPng, tags: ["文本"] } },
        );
        const callbackPkg = await publish(
            "extension",
            "test-callback",
            "1.0.0",
            "export function run(action, {text}) { return { message: text.trim() } }",
        );
        await publish("tool", "tampered", "1.0.0", "export const run = () => ({})", {
            tamper: true,
        });
        await publish("tool", "bad-icon", "1.0.0", "export const run = () => ({})", {
            display: { iconPng: "https://example.invalid/icon.svg" },
        });
        const client = new IntegrationClient(runner.endpoint, token, true);
        assert.equal((await fetch(new URL("/catalog", runner.endpoint))).status, 401);
        const toolName =
            "integration_" +
            createHash("sha256").update("test-text/normalize").digest("hex").slice(0, 20);
        const model = new IntegrationTestModel({});
        model.toolName = toolName;
        app = await createAgentApplication({
            model,
            integrations: client,
            identity: {
                authenticate: async (credential) => (credential === "Bearer admin" ? admin : user),
            },
        });

        /** 通过主服务入口验证鉴权，保持运行服务凭据在服务端。 */
        function request(path, input, principal = "admin") {
            return app.handler(
                new Request("http://local/api/v1" + path, {
                    method: input ? "POST" : "GET",
                    headers: {
                        authorization: "Bearer " + principal,
                        "content-type": "application/json",
                    },
                    ...(input ? { body: JSON.stringify(input) } : {}),
                }),
            );
        }
        assert.equal((await request("/integrations", undefined, "user")).status, 403);
        const before = await (await request("/integrations")).json();
        assert.deepEqual(before.available.map(({ id }) => id).sort(), [
            "test-callback",
            "test-text",
        ]);
        assert.ok(!("code" in before.available[0]));
        const metadata = before.available.find(({ id }) => id === toolPkg.id);
        assert.deepEqual(
            [metadata.publisher, metadata.iconPng, metadata.tags],
            ["test", iconPng, ["文本"]],
        );
        assert.equal(before.available.find(({ id }) => id === callbackPkg.id).iconPng, undefined);
        const changeInput = ({ kind, id, digest }, action, revision) => ({
            kind,
            id,
            digest,
            action,
            revision,
        });
        assert.equal(
            (await request("/integrations", changeInput(toolPkg, "install", 0), "user")).status,
            403,
        );
        assert.equal(
            (await request("/integrations", changeInput(toolPkg, "install", 0))).status,
            200,
        );
        assert.equal(
            (await request("/integrations", changeInput(callbackPkg, "install", 0))).status,
            409,
        );
        assert.equal(
            (await request("/integrations", changeInput(callbackPkg, "install", 1))).status,
            200,
        );
        const active = await client.tools();
        assert.deepEqual(await active.tools[0].invoke({ text: "  hello  " }), {
            result: { text: "hello" },
        });

        const session = await app.service.createSession({ mode: "standalone" }, user);
        const snapshotId = randomUUID();
        await app.store.saveSnapshot({
            id: snapshotId,
            version: 1,
            ownerId: user.id,
            tenantId: user.tenantId,
            mode: "standalone",
            capturedAt: new Date().toISOString(),
            context: {
                user: { id: user.id, displayName: user.displayName },
                permissions: { scopes: [] },
            },
        });
        const callback = {
            sessionId: session.id,
            contextSnapshotId: snapshotId,
            clientRequestId: "inner",
            text: "测试回调",
        };
        assert.equal(
            (await request("/integrations/extensions/test-callback/callback", callback)).status,
            404,
        );
        const accepted = await request(
            "/integrations/extensions/test-callback/callback",
            callback,
            "user",
        );
        assert.equal(accepted.status, 202);
        const { id: runId } = await accepted.json();
        await app.runner.wait(runId);
        const run = await app.store.requireRun(runId, user);
        assert.equal(run.message, "测试回调");
        const events = await app.store.listEvents(runId, user);
        assert.equal(run.status, "completed", JSON.stringify(events.at(-1)));
        assert.ok(run.mcpConfigVersion.endsWith(active.version));
        assert.ok(
            events.some(
                (event) => event.type === "tool.completed" && event.data.toolName === toolName,
            ),
        );

        const broken = await publish("tool", toolPkg.id, "1.1.0", "throw new Error('broken');");
        assert.equal(
            (await request("/integrations", changeInput(broken, "upgrade", 2))).status,
            502,
        );
        assert.equal((await client.tools()).version, active.version);
        const toggle = {
            ...changeInput(toolPkg, "configure-action", 2),
            actionId: "normalize",
            enabled: false,
        };
        assert.equal((await request("/integrations", toggle, "user")).status, 403);
        assert.equal((await request("/integrations", { ...toggle, revision: 1 })).status, 409);
        assert.equal((await request("/integrations", toggle)).status, 200);
        const disabled = await client.tools();
        assert.equal(disabled.tools.length, 0);
        assert.notEqual(disabled.version, active.version);
        await assert.rejects(active.tools[0].invoke({ text: "blocked" }), { status: 409 });
        await rm(toolPkg.path);
        await rm(callbackPkg.path);
        await runner.close();
        runner = await startRunner(env);
        const restarted = new IntegrationClient(runner.endpoint, token);
        const persisted = await restarted.catalog();
        assert.equal(persisted.installed.length, 2);
        assert.equal(persisted.revision, 3);
        assert.deepEqual(persisted.installed.find(({ id }) => id === toolPkg.id).disabledActions, [
            "normalize",
        ]);
        assert.equal((await restarted.tools()).tools.length, 0);
        await restarted.change({ ...toggle, revision: 3, enabled: true }, "test");
        assert.equal((await restarted.tools()).version, active.version);
        await restarted.change(changeInput(toolPkg, "uninstall", 4), "test");
        assert.equal((await restarted.tools()).tools.length, 0);
        assert.equal(
            JSON.parse(await readFile(env.INTEGRATION_STATE_FILE, "utf8")).audit.length,
            5,
        );
    },
);
