/** 独立集成运行服务。只有这个进程可以启动隔离容器。 */
import { createHash, createPublicKey, randomUUID, timingSafeEqual, verify } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, open, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";

const { env } = process;
const token = env.INTEGRATION_RUNNER_TOKEN ?? "";
const hash = (data) => createHash("sha256").update(data).digest();
const slug = /^[a-z][a-z0-9-]{0,39}$/;
const version = /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/;
const kinds = ["tool", "extension"];
const pngHeader = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const directories = { tool: env.INTEGRATION_TOOL_DIR, extension: env.INTEGRATION_EXTENSION_DIR };
const limit = 256 * 1024;
const stateFile = resolve(env.INTEGRATION_STATE_FILE ?? "");
const trusted = JSON.parse(env.INTEGRATION_TRUST ?? "{}");
if (token.length < 32 || !env.INTEGRATION_STATE_FILE || kinds.some((kind) => !directories[kind]))
    throw new Error("Runner token, both catalog directories and state file are required.");
const image = execFileSync(
    "docker",
    ["image", "inspect", "--format", "{{.Id}}", env.INTEGRATION_IMAGE ?? "node:22-bookworm-slim"],
    { encoding: "utf8", timeout: 10000 },
).trim();
if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw new Error("Use a local, trusted sandbox image.");

/** 校验错误只返回固定业务信息。 */
function fail(status, message) {
    throw Object.assign(new Error(message), { status });
}

/** 只接受有限尺寸的 PNG 数据，不允许外部地址或可执行图像格式。 */
function isIconPng(value) {
    if (typeof value !== "string" || value.length > 43692) return false;
    const bytes = Buffer.from(value, "base64");
    if (bytes.length < 33 || bytes.length > 32768 || bytes.toString("base64") !== value)
        return false;
    if (!bytes.subarray(0, pngHeader.length).equals(pngHeader)) return false;
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    return width >= 1 && width <= 256 && height >= 1 && height <= 256;
}

/** 校验签名覆盖的元数据和自包含模块。 */
function verifyPackage(bytes, kind) {
    if (bytes.length > limit) fail(400, "Package is too large.");
    const envelope = JSON.parse(bytes);
    const { keyId, manifest, signature } = envelope;
    if (typeof keyId !== "string" || !Object.hasOwn(trusted, keyId))
        fail(400, "Untrusted publisher.");
    const key = createPublicKey(trusted[keyId]);
    const raw = Buffer.from(manifest, "base64");
    if (
        key.asymmetricKeyType !== "ed25519" ||
        !verify(null, raw, key, Buffer.from(signature, "base64"))
    )
        fail(400, "Invalid package signature.");
    const metadata = JSON.parse(raw);
    const text = (value, max) =>
        typeof value === "string" && value.trim().length > 0 && value.length <= max;
    if (
        metadata.protocol !== 1 ||
        metadata.kind !== kind ||
        !slug.test(metadata.id) ||
        !version.test(metadata.version) ||
        !text(metadata.name, 80) ||
        !text(metadata.description, 240) ||
        (metadata.iconPng !== undefined && !isIconPng(metadata.iconPng)) ||
        (metadata.tags !== undefined &&
            (!Array.isArray(metadata.tags) ||
                metadata.tags.length > 5 ||
                !metadata.tags.every((tag) => text(tag, 20) && tag === tag.trim()) ||
                new Set(metadata.tags).size !== metadata.tags.length)) ||
        !text(metadata.code, 90000) ||
        !Array.isArray(metadata.actions) ||
        metadata.actions.length < 1 ||
        metadata.actions.length > 12 ||
        !metadata.actions.every(
            (item) => slug.test(item.id) && text(item.name, 80) && text(item.description, 240),
        ) ||
        new Set(metadata.actions.map(({ id }) => id)).size !== metadata.actions.length ||
        (kind === "extension" &&
            (metadata.actions.length !== 1 || metadata.actions[0].id !== "callback"))
    )
        fail(400, "Invalid integration manifest.");
    const actions = metadata.actions.map(({ id, name, description }) => ({
        id,
        name,
        description,
    }));
    return {
        item: {
            id: metadata.id,
            kind,
            name: metadata.name,
            version: metadata.version,
            description: metadata.description,
            publisher: keyId,
            iconPng: metadata.iconPng,
            tags: metadata.tags,
            actions,
            digest: hash(bytes).toString("hex"),
        },
        code: metadata.code,
        bytes: bytes.toString("base64"),
    };
}

const worker =
    'import {readFileSync} from "node:fs";const {code,action,input}=JSON.parse(readFileSync(0,"utf8"));const fn=(await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"))).run;if(typeof fn!=="function")throw Error("Missing run export");const result=action===null?{ready:true}:await fn(action,input);if(!result||typeof result!=="object"||Array.isArray(result))throw Error("Expected object result");process.stdout.write(JSON.stringify(result));';
let running = 0;

/** 每次调用新建容器，且只经标准输入输出交换数据。 */
async function execute(pkg, action, input) {
    if (running >= 4) fail(429, "Integration runner is busy.");
    running++;
    const name = "assistant-integration-" + randomUUID();
    try {
        return await new Promise((accept, reject) => {
            const child = spawn(
                "docker",
                [
                    "run",
                    "--rm",
                    "--pull=never",
                    "--name",
                    name,
                    "-i",
                    "--network",
                    "none",
                    "--read-only",
                    "--cap-drop=ALL",
                    "--security-opt=no-new-privileges",
                    "--memory=128m",
                    "--memory-swap=128m",
                    "--cpus=0.5",
                    "--pids-limit=24",
                    "--user",
                    "65532:65532",
                    "--entrypoint",
                    "node",
                    image,
                    "--input-type=module",
                    "-e",
                    worker,
                ],
                { stdio: ["pipe", "pipe", "ignore"], windowsHide: true },
            );
            let output = Buffer.alloc(0);
            let stopped = false;
            const stop = () => {
                if (stopped) return;
                stopped = true;
                child.kill();
                const cleanup = spawn("docker", ["rm", "-f", name], {
                    stdio: "ignore",
                    windowsHide: true,
                });
                cleanup.on("error", () => undefined);
            };
            const timer = setTimeout(stop, 30000);
            child.stdin.on("error", () => undefined);
            child.stdout.on("data", (chunk) => {
                if (output.length + chunk.length > 32 * 1024) stop();
                else output = Buffer.concat([output, chunk]);
            });
            child.once("error", () => {
                clearTimeout(timer);
                reject(
                    Object.assign(new Error("Could not start integration container."), {
                        status: 503,
                    }),
                );
            });
            child.once("close", (code) => {
                clearTimeout(timer);
                try {
                    if (stopped || code !== 0) throw new Error();
                    const result = JSON.parse(output);
                    if (!result || typeof result !== "object" || Array.isArray(result))
                        throw new Error();
                    accept(result);
                } catch {
                    reject(
                        Object.assign(new Error("Integration execution failed."), { status: 502 }),
                    );
                }
            });
            child.stdin.end(JSON.stringify({ code: pkg.code, action, input }));
        });
    } finally {
        running--;
    }
}

/** 读取目录中的常规文件并逐一验证，每次变更前重新检查。 */
async function scan() {
    const candidates = new Map();
    for (const kind of kinds) {
        for (const entry of await readdir(directories[kind], { withFileTypes: true })) {
            if (!entry.isFile() || !entry.name.endsWith("." + kind + "pkg.json")) continue;
            try {
                const file = await open(join(directories[kind], entry.name));
                try {
                    if ((await file.stat()).size > limit) continue;
                    const data = Buffer.alloc(limit + 1);
                    const { bytesRead } = await file.read(data, 0, data.length, 0);
                    const pkg = verifyPackage(data.subarray(0, bytesRead), kind);
                    candidates.set(pkg.item.digest, pkg);
                } finally {
                    await file.close();
                }
            } catch {
                // 无效制品不得进入候选列表。
            }
        }
    }
    return candidates;
}

const itemKey = ({ kind, id }) => kind + ":" + id;
const compare = (a, b) => {
    const right = b.split(".").map(Number);
    return a
        .split(".")
        .map(Number)
        .reduce((result, value, index) => result || value - right[index], 0);
};
await mkdir(dirname(stateFile), { recursive: true });
let state;
try {
    state = JSON.parse(await readFile(stateFile, "utf8"));
} catch (error) {
    if (error.code !== "ENOENT") throw error;
    state = { revision: 0, items: [], audit: [] };
}
let installed = new Map(
    state.items.map(({ kind, bytes, disabledActions }) => {
        const pkg = verifyPackage(Buffer.from(bytes, "base64"), kind);
        if (kind === "tool" && Array.isArray(disabledActions)) {
            pkg.item.disabledActions = pkg.item.actions
                .map(({ id }) => id)
                .filter((id) => disabledActions.includes(id));
        }
        return [itemKey(pkg.item), pkg];
    }),
);
let changing = false;

/** 提交在读操作完成健康检查后才发布；原状态和审计共同持久化。 */
async function change(input) {
    if (changing || input.revision !== state.revision)
        fail(409, "Integration catalog revision changed.");
    if (
        !kinds.includes(input.kind) ||
        !slug.test(input.id) ||
        !/^[a-f0-9]{64}$/.test(input.digest) ||
        !["install", "upgrade", "uninstall", "configure-action"].includes(input.action) ||
        typeof input.actor !== "string" ||
        input.actor.length > 300
    )
        fail(400, "Invalid integration change.");
    changing = true;
    try {
        const key = itemKey(input);
        const current = installed.get(key);
        const next = new Map(installed);
        if (input.action === "configure-action") {
            if (!current || current.item.digest !== input.digest)
                fail(409, "Installed package changed.");
            if (
                input.kind !== "tool" ||
                typeof input.enabled !== "boolean" ||
                !current.item.actions.some(({ id }) => id === input.actionId)
            )
                fail(400, "Invalid tool action configuration.");
            const disabled = new Set(current.item.disabledActions);
            if (input.enabled) disabled.delete(input.actionId);
            else disabled.add(input.actionId);
            // 按签名清单顺序保存，使相同设置产生稳定的运行快照版本。
            const disabledActions = current.item.actions
                .map(({ id }) => id)
                .filter((id) => disabled.has(id));
            next.set(key, { ...current, item: { ...current.item, disabledActions } });
        } else if (input.action === "uninstall") {
            if (!current || current.item.digest !== input.digest)
                fail(409, "Installed package changed.");
            next.delete(key);
        } else {
            if ((input.action === "install") === Boolean(current))
                fail(409, "Installed package changed.");
            const pkg = (await scan()).get(input.digest);
            if (
                !pkg ||
                itemKey(pkg.item) !== key ||
                (current && compare(pkg.item.version, current.item.version) <= 0)
            )
                fail(409, "No eligible package for this change.");
            const health = await execute(pkg, null, {});
            if (health.ready !== true) fail(502, "Integration failed health check.");
            if (current?.item.disabledActions?.length) {
                pkg.item.disabledActions = pkg.item.actions
                    .map(({ id }) => id)
                    .filter((id) => current.item.disabledActions.includes(id));
            }
            next.set(key, pkg);
        }
        const updated = {
            revision: state.revision + 1,
            items: [...next.values()].map(({ item, bytes }) => ({
                kind: item.kind,
                bytes,
                disabledActions: item.disabledActions,
            })),
            audit: [...state.audit.slice(-999), { at: new Date().toISOString(), ...input }],
        };
        const temporary = stateFile + "." + randomUUID();
        await writeFile(temporary, JSON.stringify(updated), { flag: "wx", mode: 0o600 });
        await rename(temporary, stateFile);
        installed = next;
        state = updated;
        return { revision: state.revision };
    } finally {
        changing = false;
    }
}

/** 读取受限 JSON 请求体。 */
async function readInput(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > 32 * 1024) fail(413, "Input too large.");
        chunks.push(chunk);
    }
    try {
        const input = JSON.parse(Buffer.concat(chunks));
        if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error();
        return input;
    } catch {
        fail(400, "Invalid JSON.");
    }
}

const server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.setHeader("Cache-Control", "no-store");
    try {
        if (!timingSafeEqual(hash(request.headers.authorization ?? ""), hash("Bearer " + token)))
            fail(401, "Integration runner authentication required.");
        let result;
        if (request.method === "GET" && request.url === "/catalog") {
            const candidates = await scan();
            result = {
                revision: state.revision,
                installed: [...installed.values()].map(({ item }) => item),
                available: [...candidates.values()]
                    .map(({ item }) => item)
                    .filter((item) => {
                        const current = installed.get(itemKey(item));
                        return !current || compare(item.version, current.item.version) > 0;
                    }),
            };
        } else if (request.method === "GET" && request.url === "/active-tools") {
            result = {
                revision: state.revision,
                installed: [...installed.values()]
                    .map(({ item }) => item)
                    .filter(({ kind }) => kind === "tool"),
            };
        } else if (request.method === "POST" && request.url === "/change") {
            result = await change(await readInput(request));
        } else if (request.method === "POST" && request.url === "/invoke") {
            const input = await readInput(request);
            const pkg = installed.get(itemKey(input));
            if (
                !pkg ||
                (input.kind === "tool" && pkg.item.digest !== input.digest) ||
                pkg.item.disabledActions?.includes(input.action) ||
                !pkg.item.actions.some(({ id }) => id === input.action)
            )
                fail(409, "Integration version or action is unavailable.");
            if (typeof input.text !== "string" || input.text.length > 8000)
                fail(400, "Invalid integration input.");
            result = await execute(pkg, input.action, { text: input.text });
        } else fail(404, "Integration runner route not found.");
        response.end(JSON.stringify(result));
    } catch (error) {
        response.statusCode = Number.isInteger(error.status) ? error.status : 503;
        response.end(
            JSON.stringify({
                message: error.status ? error.message : "Integration runner unavailable.",
            }),
        );
    }
});
server.requestTimeout = 20000;
server.listen(
    Number(env.INTEGRATION_RUNNER_PORT ?? 4319),
    env.INTEGRATION_RUNNER_HOST ?? "127.0.0.1",
    () => console.log("Integration runner ready on " + server.address().port),
);
