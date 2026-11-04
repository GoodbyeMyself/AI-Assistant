/** pack模块，负责 deploy 下的实现。 */

import { stageDocumentParser } from "./document-parser-artifacts.mjs";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const stagingDir = resolve(repoRoot, "deploy/.pack-tmp");
const outDir = resolve(repoRoot, "deploy/out");
// Windows pnpm junctions contain absolute paths and must be created at their final location.
const bundleDir = process.platform === "win32" ? outDir : stagingDir;
const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

/** 运行当前状态。 */
function run(args) {
    const result = spawnSync(pnpm, args, {
        cwd: repoRoot,
        stdio: "inherit",
        shell: process.platform === "win32",
    });
    if (result.error !== undefined) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
}

/** 检查必需的文件。 */
function requireFile(path) {
    if (!existsSync(path)) throw new Error(`Deploy bundle is missing ${path}.`);
}

run([
    "--filter",
    "@assistant/agent-server...",
    "--filter",
    "@assistant/assistant-web...",
    "--filter",
    "@assistant/assistant-embed...",
    "build",
]);

if (bundleDir === outDir) {
    // Preserve bound local approval files; replace only generated application artifacts.
    for (const service of ["server", "web", "embed", "document-parser"]) {
        const generatedDir = resolve(outDir, service);
        if (!generatedDir.startsWith(`${outDir}/`) && !generatedDir.startsWith(`${outDir}\\`))
            throw new Error("Generated artifact escaped the output directory.");
        rmSync(generatedDir, { recursive: true, force: true });
    }
} else rmSync(stagingDir, { recursive: true, force: true });
mkdirSync(bundleDir, { recursive: true });
run([
    "--filter",
    "@assistant/agent-server",
    "--prod",
    "--legacy",
    "deploy",
    resolve(bundleDir, "server"),
]);
cpSync(resolve(repoRoot, "apps/assistant-web/dist"), resolve(bundleDir, "web"), {
    recursive: true,
});
cpSync(resolve(repoRoot, "apps/assistant-embed/dist"), resolve(bundleDir, "embed"), {
    recursive: true,
});
stageDocumentParser(repoRoot, bundleDir);
requireFile(resolve(bundleDir, "document-parser/engine.py"));
requireFile(resolve(bundleDir, "server/dist/server-main.js"));
requireFile(
    resolve(bundleDir, "server/node_modules/@assistant/mcp-client-runtime/dist/query-evidence.js"),
);
requireFile(resolve(bundleDir, "web/index.html"));
requireFile(resolve(bundleDir, "embed/index.html"));

const server = await import(
    pathToFileURL(resolve(bundleDir, "server/dist/composition/create-application.js")).href
);
if (typeof server.createAgentApplication !== "function")
    throw new Error("Deployed Agent Server did not load.");

writeFileSync(
    resolve(bundleDir, "release.json"),
    `${JSON.stringify(
        {
            packedAt: new Date().toISOString(),
            services: ["server", "web", "embed"],
            optionalServices: ["document-parser"],
            businessCapabilitySource: "external-mcp",
        },
        null,
        2,
    )}\n`,
);
if (bundleDir !== outDir) {
    rmSync(outDir, { recursive: true, force: true });
    renameSync(stagingDir, outDir);
}
if (process.platform === "win32") {
    const normalizer = resolve(repoRoot, "deploy/docker/normalize-deploy-links.cjs");
    const result = spawnSync(process.execPath, [normalizer, resolve(bundleDir, "server")], {
        stdio: "inherit",
    });
    if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(`Platform deploy bundle ready at ${outDir}`);
