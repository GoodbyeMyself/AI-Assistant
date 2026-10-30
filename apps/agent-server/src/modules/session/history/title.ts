/** A stable preview of the first accepted message; no model request is needed. */
export function firstMessageTitle(message: string): string | undefined {
  const text = message.replace(/\s+/gu, " ").trim();
  if (!text) return undefined;
  const characters = Array.from(text);
  return characters.length > 20 ? `${characters.slice(0, 20).join("")}…` : text;
}

export function isDefaultSessionTitle(title: string): boolean {
  return title === "新会话" || title === "New conversation";
}
