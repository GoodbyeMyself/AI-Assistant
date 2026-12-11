/** 格式化或校验 JSON 文本，方便阅读接口样例和排查格式问题。 */

/** 执行清单中声明的动作。 */
export function run(action, { text }) {
    if (!["format", "validate"].includes(action)) throw new Error("Unknown action.");

    try {
        const value = JSON.parse(text);
        if (action === "format") return { text: JSON.stringify(value, null, 2) };
        return { valid: true };
    } catch {
        return { valid: false, error: "JSON 格式无效。" };
    }
}
