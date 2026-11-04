// User-invoked only: this command invokes pnpm. Each repository builds its own artifacts.
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const result = spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", ["pack:deploy"], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: {
        ...process.env,
        VITE_IDENTITY_MODE: process.env.VITE_IDENTITY_MODE ?? "external",
    },
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
console.log(
    "Platform artifacts ready. External MCP configuration and repositories are not build inputs.",
);
