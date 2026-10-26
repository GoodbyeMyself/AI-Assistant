import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { loadConfiguredTools, parseToolYaml } from "../dist/configured-tools/load.js";
import { executeConfiguredTool } from "../dist/configured-tools/execute.js";
import { registerConfiguredTools } from "../dist/configured-tools/register.js";
import { compileSchema, projectResult } from "../dist/configured-tools/schema.js";

const yaml = readFileSync(new URL("./fixtures/metadata.yaml", import.meta.url), "utf8");
test("data source form is explicitly declared in discovered schema while business validation stays required", async () => {
  const tools = loadConfiguredTools(fileURLToPath(new URL("../config/tools/", import.meta.url)));
  const create = tools.find((tool) => tool.name === "create_data_source");
  const validator = compileSchema(create.inputSchema);
  assert.throws(() => validator.parse({}));
  assert.throws(() => validator.parse({ name: "Example", type: "OTHER" }));
  assert.throws(() => validator.parse({ name: "Example", type: "DATABASE", password: "never-accepted" }));
  assert.deepEqual(validator.parse({ name: "Example", type: "DATABASE" }), { name: "Example", type: "DATABASE" });
  const server = new McpServer({ name: "form-schema-test", version: "1" });
  registerConfiguredTools(server, [create]);
  const client = new Client({ name: "form-client", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([server.connect(b), client.connect(a)]);
    const definition = (await client.listTools()).tools[0];
    assert.deepEqual(definition.inputSchema["x-a2ui-form"], { version: 1, title: "新建数据源" });
    assert.deepEqual(definition.inputSchema.required, ["name", "type"]);
    assert.equal(definition.inputSchema.properties.name.title, "名称");
    assert.equal(definition.annotations.readOnlyHint, false);
  } finally { await client.close(); await server.close(); }
});
test("four microservice YAMLs expose 10 reads and 12 governed CRUD writes", () => {
  const tools = loadConfiguredTools(fileURLToPath(new URL("../config/tools/", import.meta.url)));
  assert.equal(tools.length, 22);
  assert.equal(tools.filter(tool => tool.risk === "read").length, 10);
  assert.equal(tools.filter(tool => tool.risk === "write").length, 8);
  assert.equal(tools.filter(tool => tool.risk === "destructive").length, 4);
});
const auth = {
  signal: new AbortController().signal,
  authInfo: { token: "test-only-token", clientId: "test", scopes: [],
    extra: { subjectId: "test-subject", tenantId: "test-tenant" } },
};

test("approved output projection strips connection details and nested task configuration", () => {
  const schema = { type: "object", additionalProperties: false, required: ["items"], properties: {
    items: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "name"],
      properties: { id: { type: "integer" }, name: { type: "string" } } } },
  } };
  const result = projectResult({ items: [{ id: 1, name: "Visible", connectionUrl: "hidden", username: "hidden", configJson: "hidden" }], token: "hidden" }, schema);
  assert.deepEqual(result, { items: [{ id: 1, name: "Visible" }] });
});

test("YAML validates batches, rejects unsupported schema, identity and invalid mappings", () => {
  assert.equal(parseToolYaml(yaml).length, 1);
  const second = yaml.slice(yaml.indexOf("  - name:")).replace("get_configured_table_detail", "get_second_detail");
  assert.equal(parseToolYaml(`${yaml}\n${second}`).length, 2);
  assert.throws(() => parseToolYaml(yaml.replace("type: string", "type: string\n          format: date")));
  assert.throws(() => parseToolYaml(yaml.replaceAll("tableId", "tenantId")));
  assert.throws(() => parseToolYaml(yaml.replace("tableId: tableId", "tableId: missing")));
  assert.throws(() => parseToolYaml("version: 1\nversion: 1\ntools: []"));
});

test("Mock gateway: maps parameters, injects identity, validates output and blocks unsafe calls", async (t) => {
  const oldBase = process.env.PRODUCT_A_GATEWAY_BASE_URL;
  process.env.PRODUCT_A_GATEWAY_BASE_URL = "https://approved.example";
  t.after(() => {
    if (oldBase === undefined) delete process.env.PRODUCT_A_GATEWAY_BASE_URL;
    else process.env.PRODUCT_A_GATEWAY_BASE_URL = oldBase;
  });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls++;
    assert.equal(String(url), "https://approved.example/metadata/tables/orders");
    assert.equal(init.headers.get("authorization"), "Bearer test-only-token");
    assert.equal(init.headers.get("x-tenant-id"), "test-tenant");
    assert.equal(init.redirect, "error");
    assert.ok(init.signal instanceof AbortSignal);
    return Response.json({ data: { tableId: "orders", name: "Orders" } });
  });
  const [tool] = parseToolYaml(yaml);
  assert.deepEqual(await executeConfiguredTool(tool, { tableId: "orders" }, auth), { tableId: "orders", name: "Orders" });
  await assert.rejects(executeConfiguredTool(tool, { tableId: "../private" }, auth));
  await assert.rejects(executeConfiguredTool(tool, { tableId: "orders", tenantId: "other" }, auth));
  await assert.rejects(executeConfiguredTool(tool, { tableId: "orders" }, { signal: auth.signal }));
  assert.equal(calls, 1);
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: { tableId: "orders", name: "Orders", secret: "hidden" } }));
  await assert.rejects(executeConfiguredTool(tool, { tableId: "orders" }, auth));
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: "x".repeat(1048576) }));
  await assert.rejects(executeConfiguredTool(tool, { tableId: "orders" }, auth));
});

test("MCP discovers configured schemas and rejects duplicate Tool names", async () => {
  const server = new McpServer({ name: "configured-test", version: "1" });
  const tools = parseToolYaml(yaml);
  registerConfiguredTools(server, tools);
  assert.throws(() => registerConfiguredTools(server, tools));
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([server.connect(b), client.connect(a)]);
    const result = await client.listTools();
    assert.equal(result.tools[0].name, tools[0].name);
    assert.equal(result.tools[0].inputSchema.additionalProperties, false);
    assert.equal(result.tools[0].outputSchema.type, "object");
    const denied = await client.callTool({ name: tools[0].name, arguments: { tableId: "orders" } });
    assert.equal(denied.isError, true);
    assert.ok(!JSON.stringify(denied).includes("test-only-token"));
  } finally { await client.close(); await server.close(); }
});

test("production HTTP gateway requires verified business mode and an approved local origin", async (t) => {
  const keys = ["NODE_ENV", "PRODUCT_A_AUTH_MODE", "PRODUCT_A_GATEWAY_ALLOWED_ORIGIN", "PRODUCT_A_GATEWAY_ALLOW_LOCAL_HTTP", "PRODUCT_A_GATEWAY_BASE_URL"];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.NODE_ENV = "production";
  process.env.PRODUCT_A_AUTH_MODE = "business";
  process.env.PRODUCT_A_GATEWAY_ALLOWED_ORIGIN = "http://product-a-gateway:8080";
  process.env.PRODUCT_A_GATEWAY_BASE_URL = "http://product-a-gateway:8080";
  delete process.env.PRODUCT_A_GATEWAY_ALLOW_LOCAL_HTTP;
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ data: { tableId: "orders", name: "Orders" } });
  });
  const verifiedAuth = { ...auth, authInfo: { ...auth.authInfo, extra: { ...auth.authInfo.extra, businessAuthenticated: true } } };
  const [tool] = parseToolYaml(yaml);
  await assert.rejects(executeConfiguredTool(tool, { tableId: "orders" }, verifiedAuth));
  process.env.PRODUCT_A_GATEWAY_ALLOW_LOCAL_HTTP = "true";
  await executeConfiguredTool(tool, { tableId: "orders" }, verifiedAuth);
  assert.equal(calls, 1);
  for (const target of ["http://external.example:8080", "http://product-a-gateway:80"]) {
    process.env.PRODUCT_A_GATEWAY_BASE_URL = target;
    await assert.rejects(executeConfiguredTool(tool, { tableId: "orders" }, verifiedAuth));
  }
  process.env.PRODUCT_A_GATEWAY_BASE_URL = "http://product-a-gateway:8080";
  process.env.PRODUCT_A_GATEWAY_ALLOWED_ORIGIN = "http://other-host:8080";
  await assert.rejects(executeConfiguredTool(tool, { tableId: "orders" }, verifiedAuth));
  assert.equal(calls, 1);
});
