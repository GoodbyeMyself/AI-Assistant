/** 平台身份与账号认证；本文件实现 password.ts。 */

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const options = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** 提供derive。 */
function derive(password: string, salt: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        scrypt(password, salt, 32, options, (error, key) => (error ? reject(error) : resolve(key)));
    });
}

/** 提供哈希密码。 */
export async function hashPassword(password: string): Promise<string> {
    const salt = randomBytes(24).toString("hex");
    const key = await derive(password, salt);
    return `scrypt-v1:${salt}:${key.toString("hex")}`;
}

/** 验证密码。 */
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
    const match = /^scrypt-v1:([a-f0-9]{48}):([a-f0-9]{64})$/.exec(encoded);
    if (!match?.[1] || !match[2]) return false;
    const actual = await derive(password, match[1]);
    return timingSafeEqual(actual, Buffer.from(match[2], "hex"));
}
