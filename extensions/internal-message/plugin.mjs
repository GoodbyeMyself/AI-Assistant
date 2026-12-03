/** 将内网回调正文映射为会话输入。 */
export function run(action, { text }) {
    if (action !== "callback" || !text.trim()) throw new Error("Invalid callback.");
    return { message: text.trim() };
}
