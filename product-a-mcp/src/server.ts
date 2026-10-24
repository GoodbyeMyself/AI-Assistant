/** Only reviewed YAML mappings to real business APIs. */
import { McpServer } from "@modelcontextprotocol/server";
import { loadConfiguredTools } from "./configured-tools/load.js";
import { registerConfiguredTools } from "./configured-tools/register.js";
const configuredTools = loadConfiguredTools();
export function createProductAMcpServer(): McpServer {
 const server = new McpServer({name:"product-a-mcp",version:"0.1.0"},{maxToolInputElements:32});
 registerConfiguredTools(server,configuredTools); return server;
}
