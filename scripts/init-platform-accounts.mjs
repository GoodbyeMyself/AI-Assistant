// User-invoked after build. Reads a password from stdin, never from argv or logs.
import { readFileSync, mkdirSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { resolve } from "node:path";
import { hashPassword } from "../apps/agent-server/dist/modules/identity/accounts/password.js";
const target = resolve("deploy/platform-accounts/config.json");
if (existsSync(target))
    throw new Error("Platform account config exists; refusing to overwrite it.");
const password = readFileSync(0, "utf8");
if (password.length < 12 || password.length > 128 || Buffer.byteLength(password) > 256)
    throw new Error("Password must contain 12–128 characters and at most 256 UTF-8 bytes.");
const config = {
    tenantId: "platform:local",
    browserOrigins: [
        "http://127.0.0.1:8080",
        "http://localhost:8080",
        "http://127.0.0.1:5314",
        "http://localhost:5314",
        "http://127.0.0.1:5173",
        "http://localhost:5173",
    ],
    localHttp: true,
    sessionHours: 8,
    bootstrapAdmin: {
        username: "admin",
        displayName: "平台管理员",
        passwordHash: await hashPassword(password),
    },
};
mkdirSync(resolve("deploy/platform-accounts"), { recursive: true, mode: 0o700 });
chmodSync(resolve("deploy/platform-accounts"), 0o700);
writeFileSync(target, JSON.stringify(config, null, 2) + "\n", { flag: "wx", mode: 0o644 });
console.log(
    "Platform account config created; no plaintext password saved. Review origins, file readability and tenant before enabling deployment.",
);
