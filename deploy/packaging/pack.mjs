/** 只组装已构建产物；按服务更新并复用未变的后端依赖。仅由用户调用。 */
import { DOCUMENT_PARSER_FILES, stageDocumentParser } from "./document-parser-artifacts.mjs";
import { containedPath, serverPackages } from "./pack-cache.mjs";
import { serverArtifact, stageServer } from "./server-artifact.mjs";
import {
    cpSync,
    existsSync,
    mkdirSync,
    openSync,
    closeSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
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
let descriptor;
try {
    descriptor = openSync(lock, "wx");
} catch {
    throw new Error(
        "Another pack is running, or deploy/.pack.lock remains after an interruption. Confirm no pack is running before removing that lock.",
    );
}
const packedAt = new Date().toISOString();
let stagedServer;

/** 只删除已解析并验证范围的生成目录，不接触数据、环境或审批配置。 */
function removeGenerated(path) {
    rmSync(containedPath(output, path), { recursive: true, force: true });
}

try {
    const previous = existsSync(releasePath) ? JSON.parse(readFileSync(releasePath, "utf8")) : {};
    const artifacts = { ...previous.artifacts };

    // Linux 归档验证成功后才替换已有发行物。
    if (packages) stagedServer = stageServer(root, output, packages, refresh);
    // An interrupted update must not leave an old success marker on changed artifacts.
    rmSync(releasePath, { force: true });
    if (stagedServer) renameSync(stagedServer.artifact, resolve(output, serverArtifact));
    for (const service of selected.filter((item) => item !== "server")) {
        const target = resolve(output, service);
        removeGenerated(target);
        if (service === "document-parser") stageDocumentParser(root, output);
        else cpSync(resolve(root, `apps/assistant-${service}/dist`), target, { recursive: true });
        requireFile(resolve(target, service === "document-parser" ? "engine.py" : "index.html"));
    }
    for (const service of selected) artifacts[service] = { packedAt };
    const available = all.filter((service) => {
        const file =
            service === "server"
                ? serverArtifact
                : `${service}/${service === "document-parser" ? "engine.py" : "index.html"}`;
        return existsSync(resolve(output, file));
    });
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
    if (stagedServer) rmSync(stagedServer.directory, { recursive: true, force: true });
}
