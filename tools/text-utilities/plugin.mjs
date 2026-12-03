/** 提供首期通用文本工具。 */
export function run(action, { text }) {
    if (action === "normalize") return { text: text.trim().replace(/\s+/gu, " ") };
    if (action === "count") return { count: Array.from(text).length };
    throw new Error("Unknown tool action.");
}
