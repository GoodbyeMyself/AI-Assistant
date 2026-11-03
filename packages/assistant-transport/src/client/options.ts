export interface AssistantTransportOptions {
  apiBaseUrl?: string;
  mcpScope?: "platform" | "personal";
  getAccessCredential: () => string | Promise<string>;
  /** Called once when the API returns 401; may refresh credentials before a single retry. */
  onUnauthenticated?: () => void | Promise<void>;
  fetchImpl?: typeof fetch;
  reconnectAttempts?: number;
}
