/** 接收内网告警文本，去除空行并添加告警标题后交给会话。 */

/** 执行清单中声明的动作。 */
export function run(action, { text }) {
    if (!["callback"].includes(action)) throw new Error("Unknown action.");

    const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    return { message: ["内网告警", ...lines].join("\n").slice(0, 8000) };
}
