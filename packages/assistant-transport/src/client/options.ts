/** Transport 注入项：API 基址、访问凭证、MCP 作用域与 SSE 重连策略。 */

export interface AssistantTransportOptions {
    apiBaseUrl?: string;
    mcpScope?: "platform" | "personal";
    getAccessCredential: () => string | Promise<string>;
    /** API 返回 401 时调用一次，宿主可在单次重试前刷新凭证。 */
    onUnauthenticated?: () => void | Promise<void>;
    fetchImpl?: typeof fetch;
    /** SSE 断线后、Run 未终态时的最大重连次数。 */
    reconnectAttempts?: number;
}
