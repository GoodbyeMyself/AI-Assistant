// User-invoked build only. Docker copies these artifacts without executing pnpm.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, cpSync, writeFileSync } from "node:fs";
import { governanceApprovals } from "./governance-approvals.mjs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(root, "deploy/out/governance");

/** 运行当前状态。 */
function run(args) {
    const result = spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", args, {
        cwd: root,
        stdio: "inherit",
        shell: process.platform === "win32",
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
}
run(["--filter", "@business-mcp/governance", "build"]);
mkdirSync(resolve(root, "deploy/out"), { recursive: true });
rmSync(out, { recursive: true, force: true });
run(["--filter", "@business-mcp/governance", "--prod", "--legacy", "deploy", out]);
if (!existsSync(resolve(out, "dist/http.js")))
    throw new Error("Governance HTTP build artifact is missing.");
cpSync(resolve(root, "mcp/governance/tools"), resolve(out, "tools"), { recursive: true });
const { loadGovernanceSkills } = await import("../../mcp/governance/dist/skills/load.js");
const skillCatalog = loadGovernanceSkills(resolve(out, "skills"));
writeFileSync(
    resolve(out, "skills-review.json"),
    JSON.stringify(
        { catalogDigest: skillCatalog.digest, catalog: JSON.parse(skillCatalog.text) },
        null,
        2,
    ),
);
writeFileSync(resolve(out, "approvals.json"), JSON.stringify(await governanceApprovals(), null, 2));
if (process.platform === "win32") {
    const normalizer = resolve(root, "deploy/services/governance/normalize-links.cjs");
    const result = spawnSync(process.execPath, [normalizer, out], { stdio: "inherit" });
    if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log("Governance MCP deploy bundle ready.");
