/** MCP 连接、账号绑定与调用交互；本文件实现 crypto.ts。 */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/** Platform-only key derivation; no shared secret is sent to a business MCP. */
export class McpCredentialCipher {
    private readonly key: Buffer;

    /** 初始化实例依赖与状态。 */
    constructor(master: string) {
        if (!/^[a-fA-F0-9]{64}$/.test(master))
            throw new Error(
                "MCP account storage requires the existing platform MODEL_ENCRYPTION_KEY.",
            );
        this.key = Buffer.from(
            hkdfSync(
                "sha256",
                Buffer.from(master, "hex"),
                "assistant-mcp-accounts",
                "credential-v1",
                32,
            ),
        );
    }

    /** 加密当前状态。 */
    encrypt(scope: string, value: string) {
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", this.key, iv);
        cipher.setAAD(Buffer.from(scope));
        const content = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
        return [
            "v1",
            iv.toString("base64url"),
            cipher.getAuthTag().toString("base64url"),
            content.toString("base64url"),
        ].join(".");
    }

    /** 解密当前状态。 */
    decrypt(scope: string, value: string) {
        const parts = value.split(".");
        if (parts.length !== 4 || parts[0] !== "v1" || !parts[1] || !parts[2] || !parts[3])
            throw new Error("Invalid encrypted MCP credential.");
        const cipher = createDecipheriv(
            "aes-256-gcm",
            this.key,
            Buffer.from(parts[1], "base64url"),
        );
        cipher.setAAD(Buffer.from(scope));
        cipher.setAuthTag(Buffer.from(parts[2], "base64url"));
        return Buffer.concat([
            cipher.update(Buffer.from(parts[3], "base64url")),
            cipher.final(),
        ]).toString("utf8");
    }
}
