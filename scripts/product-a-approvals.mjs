/** Explicit approval for this reviewed deployment file only; never approves remote discovery. */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

export async function productAApprovals() {
  const file = new URL("../product-a-mcp/config/tools/product-a.yaml", import.meta.url);
  const digest = createHash("sha256").update(readFileSync(file, "utf8").replaceAll("\r\n", "\n")).digest("hex");
  if (digest !== "c768f176feef1e4e6cf6b599c85e918bf348836fdc098cf1be33035dbfebf759")
    throw new Error("Product A YAML changed; review and update its explicit deployment approval first.");
  const { parseToolYaml } = await import("../product-a-mcp/dist/configured-tools/load.js");
  const { registerConfiguredTools } = await import("../product-a-mcp/dist/configured-tools/register.js");
  const { McpServer } = await import("../product-a-mcp/node_modules/@modelcontextprotocol/server/dist/index.mjs");
  const tools = parseToolYaml(readFileSync(fileURLToPath(file), "utf8"));
  const allowed = ["list_data_sources", "get_data_source", "list_metadata_tasks", "get_metadata_task", "get_workbench_overview", "list_devices", "list_device_collection_tasks"];
  if (tools.length !== allowed.length || tools.some((tool) => !allowed.includes(tool.name))) throw new Error("Unexpected business Tool list.");
  const server = new McpServer({ name: "product-a-business-approval", version: "1" });
  registerConfiguredTools(server, tools);
  const client = new Client({ name: "local-deployment", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
    return JSON.stringify(value);
  }
  try {
    await Promise.all([server.connect(b), client.connect(a)]);
    const { tools: definitions } = await client.listTools();
    return definitions.map(({ name, inputSchema, outputSchema }) => ({ toolName: name,
      schemaDigest: createHash("sha256").update(canonical({ inputSchema, outputSchema })).digest("hex"), riskLevel: "read" }));
  } finally { await client.close(); await server.close(); }
}
