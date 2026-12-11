/** 接收内网表单的 JSON 文本，将标题与字段整理成可读的会话消息。 */

/** 执行清单中声明的动作。 */
export function run(action, { text }) {
    if (!["callback"].includes(action)) throw new Error("Unknown action.");

    let form;
    try {
        form = JSON.parse(text);
    } catch {
        return { message: "表单正文不是有效 JSON。" };
    }
    if (
        typeof form?.title !== "string" ||
        !form.fields ||
        typeof form.fields !== "object" ||
        Array.isArray(form.fields)
    ) {
        return { message: "表单需要 title 和 fields 字段。" };
    }
    const fields = Object.entries(form.fields).map(
        ([key, value]) => `${key}：${JSON.stringify(value)}`,
    );
    return { message: [form.title, ...fields].join("\n").slice(0, 8000) };
}
