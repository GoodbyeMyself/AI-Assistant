/** 浏览器侧助手平台 HTTP/SSE 传输层，向 SDK 与 Shell 导出 Transport 与 Chat 端口。 */

export type * from "./types/resources.js";
export type * from "./chat/port.js";
export type { AssistantTransportOptions } from "./client/options.js";
export { AssistantApiError } from "./client/errors.js";
export { AssistantApiTransport } from "./client/api-transport.js";
export { AgUiChatAgentPort } from "./chat/ag-ui-port.js";
