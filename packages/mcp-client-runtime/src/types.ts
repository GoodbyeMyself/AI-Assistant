/** MCP 客户端最小端口与平台治理元数据键，供发现、调用与风险校验共用。 */

import type { Client } from "@modelcontextprotocol/client";

/** 远端 Tool 上声明风险等级时使用的 `_meta` 键，须与 MCP Server 治理协议一致。 */
export const PLATFORM_GOVERNANCE_META_KEY = "com.deep-agents.platform/governance";

/** 运行时仅需 list/call/close，便于测试与 HTTP/stdio 连接复用同一发现逻辑。 */
export type McpClientPort = Pick<Client, "listTools" | "callTool" | "close">;

/** MCP Tool 入参/出参在平台侧要求的 JSON Schema 根类型。 */
export interface McpJsonObjectSchema extends Record<string, unknown> {
    type: "object";
}
