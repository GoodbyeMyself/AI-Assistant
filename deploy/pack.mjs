/** 只组装已构建产物；按服务更新并复用未变的后端依赖。仅由用户调用。 */
import { DOCUMENT_PARSER_FILES, stageDocumentParser } from "./scripts/document-parser-artifacts.mjs";
import {
    containedPath,
    dependencyFingerprint,
    refreshWorkspaceDist,
    serverPackages,
    supportsDistRefresh,
    workspaceTargets,
} from "./scripts/pack-cache.mjs";
import { spawnSync } from "node:child_process";
import {
    cpSync,
    existsSync,
    mkdirSync,
    openSync,
    closeSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const output = resolve(root, "deploy/out");
const argv = process.argv.slice(2).filter((arg) => arg !== "--");
let selection = "all";
let refresh = false;
for (let index = 0; index < argv.length; index++) {
    if (argv[index] === "--service") selection = argv[++index];
    else if (argv[index] === "--refresh-deps") refresh = true;
    else throw new Error(`Unknown pack option: ${argv[index]}`);
}
const all = ["server", "web", "embed", "document-parser"];
if (selection !== "all" && !all.includes(selection))
    throw new Error("Use --service server|web|embed|document-parser|all.");
const selected = selection === "all" ? all : [selection];
const packages = selected.includes("server") ? serverPackages(root) : undefined;

/** 先检查所有输入，缺少构建产物时不改动现有发行目录。 */
function requireFile(file) {
    if (!existsSync(file))
        throw new Error(`Missing build artifact: ${file}. Run the matching build command first.`);
}
for (const service of selected) {
    if (service === "server") {
        requireFile(resolve(root, "apps/agent-server/dist/server-main.js"));
        for (const { folder } of packages.values()) requireFile(resolve(folder, "dist"));
    } else if (service === "document-parser") {
        for (const file of DOCUMENT_PARSER_FILES)
            requireFile(resolve(root, "services/document-parser", file));
    } else requireFile(resolve(root, `apps/assistant-${service}/dist/index.html`));
}
mkdirSync(output, { recursive: true });
if (relative(resolve(realpathSync(root), "deploy/out"), realpathSync(output)) !== "")
    throw new Error("Deployment output must not redirect to another directory.");
const lock = resolve(root, "deploy/.pack.lock");
const releasePath = resolve(output, "release.json");
const previous = existsSync(releasePath) ? JSON.parse(readFileSync(releasePath, "utf8")) : {};
let descriptor;
try {
    descriptor = openSync(lock, "wx");
} catch {
    throw new Error(
        "Another pack is running, or deploy/.pack.lock remains after an interruption. Confirm no pack is running before removing that lock.",
    );
}
const packedAt = new Date().toISOString();
const artifacts = { ...previous.artifacts };

/** 只删除已解析并验证范围的生成目录，不接触数据、环境或审批配置。 */
function removeGenerated(path) {
    rmSync(containedPath(output, path), { recursive: true, force: true });
}

/** 后端依赖重组时才调用 pnpm deploy，绝不隐式执行 build。 */
function deployDependencies(server) {
    removeGenerated(server);
    const result = spawnSync(
        process.platform === "win32" ? "pnpm.cmd" : "pnpm",
        ["--filter", "@assistant/agent-server", "--prod", "--legacy", "deploy", server],
        {
            cwd: root,
            stdio: "inherit",
            shell: process.platform === "win32",
        },
    );
    if (result.error) throw result.error;
    if (result.status !== 0)
        throw new Error("pnpm deploy failed; no successful release was recorded.");
    // Absolute Windows junctions must be normalized only after a fresh deploy.
    if (process.platform === "win32") {
        const normalized = spawnSync(
            process.execPath,
            [resolve(root, "deploy/docker/normalize-deploy-links.cjs"), server],
            { stdio: "inherit" },
        );
        if (normalized.status !== 0) throw new Error("Deploy links could not be normalized.");
    }
}

/** 在独立进程导入发行物，避免本进程模块缓存掩盖刷新后的问题。 */
function validateServer(server) {
    requireFile(resolve(server, "dist/server-main.js"));
    requireFile(
        resolve(server, "node_modules/@assistant/mcp-client-runtime/dist/query-evidence.js"),
    );
    const url = pathToFileURL(resolve(server, "dist/composition/create-application.js")).href;
    const check = spawnSync(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            `const m=await import(${JSON.stringify(url)});if(typeof m.createAgentApplication!=="function")throw Error("Invalid server export");`,
        ],
        { stdio: "inherit" },
    );
    if (check.status !== 0) throw new Error("Packaged server import failed.");
}

try {
    // An interrupted update must not leave an old success marker on changed artifacts.
    rmSync(releasePath, { force: true });
    if (selected.includes("server")) {
        const server = resolve(output, "server");
        const marker = resolve(server, ".deploy-dependencies.json");
        const fingerprint = dependencyFingerprint(root, packages);
        let cached;
        try {
            cached = JSON.parse(readFileSync(marker, "utf8"));
        } catch {
            cached = undefined;
        }
        let reuse =
            !refresh && cached?.fingerprint === fingerprint && supportsDistRefresh(packages);
        let targets;
        if (reuse) {
            try {
                targets = workspaceTargets(server, packages);
            } catch {
                reuse = false;
            }
        }
        rmSync(marker, { force: true });
        if (reuse) {
            console.log(
                "Reusing server dependencies; refreshing all production workspace dist outputs.",
            );
            refreshWorkspaceDist(server, packages, targets);
            try {
                validateServer(server);
            } catch {
                console.log(
                    "Cached dependencies failed validation; rebuilding the deployment dependencies.",
                );
                reuse = false;
            }
        }
        if (!reuse) {
            console.log(
                "Dependency cache missing, changed or explicitly refreshed; running pnpm deploy.",
            );
            deployDependencies(server);
            validateServer(server);
        }
        writeFileSync(marker, JSON.stringify({ fingerprint, createdAt: packedAt }) + "\n");
    }
    for (const service of selected.filter((item) => item !== "server")) {
        const target = resolve(output, service);
        removeGenerated(target);
        if (service === "document-parser") stageDocumentParser(root, output);
        else cpSync(resolve(root, `apps/assistant-${service}/dist`), target, { recursive: true });
        requireFile(resolve(target, service === "document-parser" ? "engine.py" : "index.html"));
    }
    for (const service of selected) artifacts[service] = { packedAt };
    const available = all.filter((service) =>
        existsSync(
            resolve(
                output,
                service,
                service === "server"
                    ? "dist/server-main.js"
                    : service === "document-parser"
                      ? "engine.py"
                      : "index.html",
            ),
        ),
    );
    writeFileSync(
        releasePath,
        JSON.stringify(
            {
                packedAt,
                updatedServices: selected,
                artifacts,
                services: available.filter((service) => service !== "document-parser"),
                optionalServices: available.filter((service) => service === "document-parser"),
                businessCapabilitySource: "external-mcp",
            },
            null,
            2,
        ) + "\n",
    );
    console.log(`Packaged ${selected.join(", ")} without building. Output: ${output}`);
} finally {
    closeSync(descriptor);
    rmSync(lock, { force: true });
}
