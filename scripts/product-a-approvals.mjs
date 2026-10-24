/** Explicit approval for this reviewed deployment file only; never approves remote discovery. */
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

export async function productAApprovals() {
  const approvedFiles = {
  "data-source.yaml": "043a32d1bdaeb6f6663170525d4def29109f266fb933fbfde5c5aa54d343c784",
  "data-metadata.yaml": "14b48da9b519746a2074d005ae92a11fbf7cd5ca67e38e42daf4ea8c1b873e23",
  "iot-device.yaml": "ffb5ded0c32330240427df461725d26f20249e98da8a81e480b2c2b02d082b50",
  "iot-collection.yaml": "dd4a6c98696fa476154efc1f359ad9352286e92e6b522f560daeed6b84b20b78"
};
  const directory = new URL("../product-a-mcp/config/tools/", import.meta.url);
  const names = readdirSync(directory).filter(name => /\.ya?ml$/i.test(name)).sort();
  if (JSON.stringify(names) !== JSON.stringify(Object.keys(approvedFiles).sort())) throw new Error("Unapproved microservice YAML file list.");
  const { parseToolYaml } = await import("../product-a-mcp/dist/configured-tools/load.js");
  const { registerConfiguredTools } = await import("../product-a-mcp/dist/configured-tools/register.js");
  const { McpServer } = await import("../product-a-mcp/node_modules/@modelcontextprotocol/server/dist/index.mjs");
  const tools = names.flatMap(name => {
    const source = readFileSync(new URL(name, directory), "utf8");
    const digest = createHash("sha256").update(source.replaceAll("\r\n", "\n")).digest("hex");
    if (digest !== approvedFiles[name]) throw new Error("Product A YAML changed; review its explicit deployment approval first.");
    return parseToolYaml(source);
  });
  if (tools.length !== 22 || new Set(tools.map(tool => tool.name)).size !== tools.length) throw new Error("Unexpected business Tool list.");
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
      schemaDigest: createHash("sha256").update(canonical({ inputSchema, outputSchema })).digest("hex"), riskLevel: tools.find(tool => tool.name === name).risk }));
  } finally { await client.close(); await server.close(); }
}
