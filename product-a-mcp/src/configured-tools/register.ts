import type { McpServer } from "@modelcontextprotocol/server";
import { productAAuthFromToolContext } from "../tools/auth-from-context.js";
import { productAReadOnlyToolAnnotations, productAReadOnlyToolMeta } from "../tools/read-only-tool.js";
import { executeConfiguredTool } from "./execute.js";
import { compileSchema, type ConfiguredTool } from "./schema.js";

export function registerConfiguredTools(server: McpServer, tools: readonly ConfiguredTool[]): void {
  for (const tool of tools) {
    server.registerTool(tool.name, {
      description: tool.description,
      inputSchema: compileSchema(tool.inputSchema), outputSchema: compileSchema(tool.response.outputSchema),
      annotations: productAReadOnlyToolAnnotations, _meta: productAReadOnlyToolMeta,
    }, async (input, context) => {
      try {
        const result = await executeConfiguredTool(tool, input, productAAuthFromToolContext(context));
        return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
      } catch {
        // Do not expose upstream bodies, credentials, URLs or validation values.
        console.error(JSON.stringify({ event: "configured_tool_failed", tool: tool.name }));
        return { isError: true, content: [{ type: "text", text: "Product A request failed or was denied." }] };
      }
    });
  }
}
