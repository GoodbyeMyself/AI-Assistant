/** 限制业务身份的 MCP 方法，不将业务 Token 用于平台元数据发现。 */

/** 仅允许业务调用所需的握手、ping 与 tools/call，拒绝歧义信封及批请求。 */
export async function businessRequestAllowed(request: Request): Promise<boolean> {
    if (request.method !== "POST") return false;
    try {
        const raw: unknown = await request.clone().json();
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
        const message = raw as Record<string, unknown>;
        const method = message["method"];
        if (message["jsonrpc"] !== "2.0" || typeof method !== "string") return false;

        // 协商需要 server/discover，但不需要 tools/list 或静态 Resources。
        // 与 SDK 同时拒绝头/正文不一致，避免按两个不同方法进行授权和分派。
        const header = request.headers.get("mcp-method");
        if (header !== null && header !== method) return false;
        return [
            "server/discover",
            "initialize",
            "notifications/initialized",
            "ping",
            "tools/call",
        ].includes(method);
    } catch {
        return false;
    }
}
