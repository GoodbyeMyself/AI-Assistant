/**
 * 开发态 Token 规范化：接受纯 Token 或 Authorization 头文本，拒绝 Cookie 语法与非法字符。
 */

/** 去掉 Bearer 前缀并校验长度与可打印字符，避免误粘贴 Cookie 或多行内容。 */
export function normalizeToken(value: string): string {
    const token = value.trim().replace(/^Bearer\s+/i, "");

    if (!token || token.length > 16_384 || /[^\x21-\x7e]|[;,"\\]/.test(token)) {
        throw new Error("请粘贴 Token 值或 Bearer Token，不要粘贴 Cookie 属性、引号或多行文本。");
    }

    return token;
}
