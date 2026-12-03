/** 整理多行清单，支持去重和统计非空行。 */

/** 执行清单中声明的动作。 */
export function run(action, { text }) {
    if (!["unique", "count-lines"].includes(action)) throw new Error("Unknown action.");

    const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    if (action === "unique") return { text: [...new Set(lines)].join("\n") };
    return { count: lines.length };
}
