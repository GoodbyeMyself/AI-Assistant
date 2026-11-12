// User-invoked build only. Docker copies these artifacts without executing pnpm.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, cpSync, writeFileSync } from "node:fs";
import { productAApprovals } from "./product-a-approvals.mjs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(root, "deploy/out/product-a");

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
run(["--filter", "@business-mcp/product-a", "build"]);
mkdirSync(resolve(root, "deploy/out"), { recursive: true });
rmSync(out, { recursive: true, force: true });
run(["--filter", "@business-mcp/product-a", "--prod", "--legacy", "deploy", out]);
if (!existsSync(resolve(out, "dist/http.js")))
    throw new Error("Product A HTTP build artifact is missing.");
cpSync(resolve(root, "mcp/product-a/tools"), resolve(out, "tools"), { recursive: true });
const { loadProductASkills } = await import("../../mcp/product-a/dist/skills/load.js");
const skillCatalog = loadProductASkills(resolve(out, "skills"));
writeFileSync(
    resolve(out, "skills-review.json"),
    JSON.stringify(
        { catalogDigest: skillCatalog.digest, catalog: JSON.parse(skillCatalog.text) },
        null,
        2,
    ),
);
writeFileSync(resolve(out, "approvals.json"), JSON.stringify(await productAApprovals(), null, 2));
if (process.platform === "win32") {
    const normalizer = resolve(root, "deploy/services/product-a/normalize-links.cjs");
    const result = spawnSync(process.execPath, [normalizer, out], { stdio: "inherit" });
    if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log("Product A MCP deploy bundle ready.");
