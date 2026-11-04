// Run explicitly after reviewing every Skill below the selected deployment-owned directory.
import { writeFile, lstat } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { preparePlatformSkillDirectoryApproval } from "../packages/platform-extension-runtime/dist/index.js";

const root = resolve(fileURLToPath(new URL("../skills", import.meta.url)));
const arguments_ = process.argv.slice(2);
if (arguments_[0] === "--") arguments_.shift();
if (arguments_.length > 1) throw new Error("Provide at most one reviewed Skill directory.");
const directory = resolve(arguments_[0] ?? root);
const result = await preparePlatformSkillDirectoryApproval(directory);
for (const name of ["manifest.json", "approval.json"]) {
    const stats = await lstat(join(directory, name)).catch((error) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
    });
    if (stats && (stats.isSymbolicLink() || !stats.isFile()))
        throw new Error("Invalid approval output target.");
}
// A crash between these writes fails closed on the next startup.
await writeFile(join(directory, "manifest.json"), JSON.stringify(result.manifest, null, 2) + "\n");
await writeFile(join(directory, "approval.json"), JSON.stringify(result.approval, null, 2) + "\n");
console.log(
    `Approved ${result.manifest.contributes.skills.length} reviewed platform Skills. Restart the Agent Server to load this snapshot.`,
);
