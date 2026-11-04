/** A stable preview of the first accepted message; no model request is needed. */
export function firstMessageTitle(message: string): string | undefined {
    const text = message.replace(/\s+/gu, " ").trim();
    if (!text) return undefined;
    const characters = Array.from(text);
    return characters.length > 20 ? `${characters.slice(0, 20).join("")}…` : text;
}

/** 判断默认会话标题。 */
export function isDefaultSessionTitle(title: string): boolean {
    return title === "新会话" || title === "New conversation";
}
