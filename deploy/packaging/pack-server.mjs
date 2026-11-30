/** 在 Linux 文件系统组装、验证和归档后端发行包。 */
import { execFileSync } from "node:child_process";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readlinkSync,
    readdirSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
    containedPath,
    dependencyFingerprint,
    refreshWorkspaceArtifacts,
    serverPackages,
    supportsDistRefresh,
    workspaceArtifactDirectories,
    workspaceTargets,
} from "./pack-cache.mjs";

if (process.platform !== "linux") throw new Error("Server packages must be assembled on Linux.");

const temporary = mkdtempSync(join(tmpdir(), "assistant-server-pack-"));
const root = join(temporary, "workspace");
const server = join(temporary, "server");
const previous = "/previous.tar.gz";
const marker = ".deploy-dependencies.json";

/** 验证归档解开后能独立解析相对链接。 */
function validateLinks(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const file = join(directory, entry.name);
        if (entry.isSymbolicLink()) {
            if (isAbsolute(readlinkSync(file)))
                throw new Error("Deployment links must be relative.");
            const target = realpathSync(file);
            if (target !== server) containedPath(server, target);
        } else if (entry.isDirectory()) validateLinks(file);
    }
}

/** 用独立进程验证产物可以加载，避免复用 Node 模块缓存。 */
function validateServer(packages) {
    validateLinks(server);
    for (const [name, targets] of workspaceTargets(server, packages)) {
        for (const target of targets) {
            for (const directory of workspaceArtifactDirectories(packages.get(name).manifest)) {
                if (!existsSync(join(target, directory)))
                    throw new Error(`Missing packaged workspace artifact: ${name}/${directory}`);
            }
        }
    }
    for (const path of [
        "dist/server-main.js",
        "node_modules/@assistant/mcp-client-runtime/dist/query-evidence.js",
    ]) {
        if (!existsSync(join(server, path))) throw new Error(`Missing packaged file: ${path}`);
    }
    const url = pathToFileURL(join(server, "dist/composition/create-application.js")).href;
    execFileSync(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            `const {createAgentApplication}=await import(${JSON.stringify(url)});if(typeof createAgentApplication!=="function")throw Error("Invalid server export");`,
        ],
        { stdio: "inherit" },
    );
}

/** 展开上一份 Linux 归档并刷新 dist，失败时退回完整依赖组装。 */
function reuseServer(packages, fingerprint) {
    if (!existsSync(previous) || !supportsDistRefresh(packages)) return false;
    try {
        const cached = JSON.parse(
            execFileSync("tar", ["-xOzf", previous, `./${marker}`], { encoding: "utf8" }),
        );
        if (cached.fingerprint !== fingerprint) return false;
        mkdirSync(server);
        execFileSync("tar", ["-xzf", previous, "-C", server], { stdio: "inherit" });
        refreshWorkspaceArtifacts(server, packages, workspaceTargets(server, packages));
        validateServer(packages);
        console.log("Reused Linux server dependencies and refreshed workspace dist outputs.");
        return true;
    } catch {
        console.log(
            "Cached Linux dependencies failed validation; rebuilding production dependencies.",
        );
        rmSync(server, { recursive: true, force: true });
        return false;
    }
}

try {
    cpSync("/input", root, { recursive: true });
    const packages = serverPackages(root);
    const fingerprint = dependencyFingerprint(root, packages);
    if (!reuseServer(packages, fingerprint)) {
        console.log("Assembling production dependencies on Linux with pnpm deploy.");
        // legacy deploy 会把提升的工作区包链接回源码目录。直接依赖仍由 deploy 注入。
        execFileSync(
            "corepack",
            [
                "pnpm",
                "--config.hoist-workspace-packages=false",
                "--filter",
                "@assistant/agent-server",
                "--prod",
                "--legacy",
                "deploy",
                server,
            ],
            {
                cwd: root,
                stdio: "inherit",
            },
        );
        validateServer(packages);
    }
    writeFileSync(
        join(server, marker),
        JSON.stringify({ fingerprint, createdAt: new Date().toISOString() }) + "\n",
    );
    execFileSync("tar", ["-czf", "/output/server.tar.gz", "-C", server, "."], { stdio: "inherit" });
} finally {
    rmSync(temporary, { recursive: true, force: true });
}
