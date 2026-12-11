/** 将 YAML 配置化 Tool 注册到 MCP Server，并挂载治理元数据与脱敏策略摘要。 */

import type { McpServer } from "@modelcontextprotocol/server";
import { governanceAuthFromToolContext } from "../mcp/auth-context.js";
import { PLATFORM_GOVERNANCE_META_KEY } from "../mcp/governance.js";
import { executeConfiguredTool, ProtectionAuditWriteOutcomeUnknown } from "./execute.js";
import { compileSchema, type ConfiguredTool } from "./schema.js";
import { GovernanceBusinessRejection } from "./business-error.js";
import { DATA_PROTECTION_POLICY, protectionDigest } from "../security/data-protection.js";

/** 遍历 tools 数组，为每个定义调用 `server.registerTool`。 */
export function registerConfiguredTools(server: McpServer, tools: readonly ConfiguredTool[]): void {
    for (const tool of tools) {
        server.registerTool(
            tool.name,
            {
                description: tool.description,
                inputSchema: compileSchema(tool.inputSchema),
                outputSchema: compileSchema(tool.response.outputSchema).meta({
                    "x-assistant-data-policy": {
                        version: DATA_PROTECTION_POLICY.version,
                        digest: protectionDigest(tool.response.protection),
                    },
                }),
                annotations: {
                    readOnlyHint: tool.risk === "read",
                    destructiveHint: tool.risk === "destructive",
                    idempotentHint: tool.risk === "read",
                    openWorldHint: false,
                },
                _meta: {
                    [PLATFORM_GOVERNANCE_META_KEY]: { protocolVersion: "1", riskLevel: tool.risk },
                },
            },
            async (input, context) => {
                try {
                    const result = await executeConfiguredTool(
                        tool,
                        input,
                        governanceAuthFromToolContext(context),
                    );
                    return {
                        content: [{ type: "text", text: JSON.stringify(result) }],
                        structuredContent: result,
                    };
                } catch (error) {
                    if (error instanceof ProtectionAuditWriteOutcomeUnknown) {
                        const message =
                            "审计记录写入失败，业务写操作结果不确定。请核对原系统记录。";
                        return {
                            isError: true,
                            content: [{ type: "text", text: message }],
                            _meta: {
                                "com.deep-agents.platform/public-error": {
                                    code: "MCP_WRITE_OUTCOME_UNKNOWN",
                                    message,
                                },
                            },
                        };
                    }
                    if (error instanceof GovernanceBusinessRejection)
                        return {
                            isError: true,
                            content: [{ type: "text", text: error.publicError.message }],
                            _meta: { "com.deep-agents.platform/public-error": error.publicError },
                        };
                    // 不向客户端暴露上游响应体、凭证、URL 或校验失败细节。
                    console.error(
                        JSON.stringify({ event: "configured_tool_failed", tool: tool.name }),
                    );
                    return {
                        isError: true,
                        content: [
                            { type: "text", text: "Governance request failed or was denied." },
                        ],
                    };
                }
            },
        );
    }
}
