/** register 模块；所属目录：mcp/product-a/src/configured-tools。 */

import type { McpServer } from "@modelcontextprotocol/server";
import { productAAuthFromToolContext } from "../mcp/auth-context.js";
import { PLATFORM_GOVERNANCE_META_KEY } from "../mcp/governance.js";
import { executeConfiguredTool } from "./execute.js";
import { compileSchema, type ConfiguredTool } from "./schema.js";
import { ProductABusinessRejection } from "./business-error.js";
import { DATA_PROTECTION_POLICY, protectionDigest } from "../security/data-protection.js";

/** 注册Configured工具。 */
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
                        productAAuthFromToolContext(context),
                    );
                    return {
                        content: [{ type: "text", text: JSON.stringify(result) }],
                        structuredContent: result,
                    };
                } catch (error) {
                    if (error instanceof ProductABusinessRejection)
                        return {
                            isError: true,
                            content: [{ type: "text", text: error.publicError.message }],
                            _meta: { "com.deep-agents.platform/public-error": error.publicError },
                        };
                    // Do not expose upstream bodies, credentials, URLs or validation values.
                    console.error(
                        JSON.stringify({ event: "configured_tool_failed", tool: tool.name }),
                    );
                    return {
                        isError: true,
                        content: [
                            { type: "text", text: "Product A request failed or was denied." },
                        ],
                    };
                }
            },
        );
    }
}
