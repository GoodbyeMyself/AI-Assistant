/** 审计匿名索引使用 MCP 本地秘密，不需要与任何客户端共享。 */
import { randomBytes } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** 首次启动持久生成；保留旧密钥以保证历史索引可查，禁止静默轮换。 */
export function auditReferenceSecret(directory: string): string {
    const configured =
        process.env["GOVERNANCE_AUDIT_REFERENCE_SECRET"] ||
        process.env["GOVERNANCE_MCP_DELEGATION_SECRET"] ||
        process.env["PRODUCT_A_MCP_DELEGATION_SECRET"];
    if (configured && (configured.length < 64 || /[\r\n]/.test(configured)))
        throw new Error("Invalid local audit reference secret.");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = join(directory, ".reference-secret");
    try {
        const fd = openSync(file, "wx", 0o600);
        try {
            writeFileSync(fd, configured || randomBytes(32).toString("hex"));
            fsyncSync(fd);
        } finally {
            closeSync(fd);
        }
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const secret = readFileSync(file, "utf8");
    if (secret.length < 64 || /[\r\n]/.test(secret) || (configured && secret !== configured))
        throw new Error("Invalid persisted audit reference secret.");
    return secret;
}
