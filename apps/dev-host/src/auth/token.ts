/** Accept a token value or a copied Authorization header value, never Cookie syntax. */
export function normalizeToken(value: string): string {
    const token = value.trim().replace(/^Bearer\s+/i, "");
    if (!token || token.length > 16_384 || /[^\x21-\x7e]|[;,"\\]/.test(token)) {
        throw new Error("请粘贴 Token 值或 Bearer Token，不要粘贴 Cookie 属性、引号或多行文本。");
    }
    return token;
}
