/** 选项模块，负责 src/client 下的实现。 */

export interface AssistantTransportOptions {
    apiBaseUrl?: string;
    mcpScope?: "platform" | "personal";
    getAccessCredential: () => string | Promise<string>;
    /** Called once when the API returns 401; may refresh credentials before a single retry. */
    onUnauthenticated?: () => void | Promise<void>;
    fetchImpl?: typeof fetch;
    reconnectAttempts?: number;
}
