import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { createHash, createHmac } from "node:crypto";
import { McpConnectionService } from "../../apps/agent-server/dist/modules/mcp/connection-service.js";
import { MemoryMcpConnectionRepository } from "../../apps/agent-server/dist/modules/mcp/connection-repository.js";
import { readHttpMcpDeploymentConfig } from "../../apps/agent-server/dist/composition/http-mcp-bootstrap.js";
import { discoverMcpTools } from "../../packages/mcp-client-runtime/dist/index.js";
import { createAgentApplication } from "../../apps/agent-server/dist/composition/create-application.js";
import { createApiHandler } from "../../apps/agent-server/dist/http/api.js";
import { FakeStreamingChatModel } from "@langchain/core/utils/testing";

const admin = {
  id: "admin",
  tenantId: "tenant",
  displayName: "Admin",
  authorizationRef: "test",
  permissionScopes: ["platform:admin"],
  authorizedObjectIds: [],
};
const user = { ...admin, id: "user", permissionScopes: [] };
const input = (revision = 0) => ({
  revision,
  serverId: "business-mcp",
  name: "业务测试连接",
  endpoint: "https://mcp.example.com/mcp",
  authProfileId: "public",
});
const definitions = ["read_item", "delete_item"].map((name, index) => ({
  name,
  description: name,
  inputSchema: { type: "object", properties: {} },
  outputSchema: { type: "object", properties: {} },
  annotations: { readOnlyHint: index === 0, destructiveHint: index === 1 },
  _meta: {
    "com.deep-agents.platform/governance": {
      protocolVersion: "1",
      riskLevel: index === 0 ? "read" : "destructive",
    },
  },
}));
const candidates = await discoverMcpTools(
  { listTools: async () => ({ tools: definitions }) },
  { serverId: "business-mcp" },
);
async function fixture(options = {}) {
  const service = new McpConnectionService(
    options.repository ?? new MemoryMcpConnectionRepository(),
    options.environment ?? {},
    options.seed ?? (() => undefined),
    options.discover ?? (async () => candidates),
    options.now,
  );
  await service.initialize();
  return service;
}

test("audit query requires platform admin and signs a bounded request to the approved MCP", async (t) => {
  const secret = "test-audit-shared-secret-".repeat(4);
  const delegation = "test-delegation-secret-".repeat(4);
  let calls = 0;
  const server = createServer(async (request, response) => {
    calls++;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString("utf8");
    const [payload, signature] = request.headers.authorization.slice("Bearer ".length).split(".");
    assert.equal(signature, createHmac("sha256", secret).update(payload).digest("base64url"));
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    assert.equal(claims.tenant, admin.tenantId);
    assert.equal(claims.digest, createHash("sha256").update(body).digest("hex"));
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ items: [] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  const environment = { ASSISTANT_LOCAL_DEMO: "true", MCP_AUDIT_SERVER_ID: "business-mcp", MCP_AUDIT_SHARED_SECRET: secret, MCP_DELEGATION_SECRET: delegation };
  const service = await fixture({ environment, seed: () => ({ secret: delegation, servers: [{ serverId: "business-mcp", endpoint: `http://127.0.0.1:${port}/mcp`, allowedHosts: [`127.0.0.1:${port}`], localDemoHttp: true, enabled: true, authentication: "current-user", approvals: [] }] }) });
  await assert.rejects(service.protectionAudit({}, user), { code: "FORBIDDEN" });
  await assert.rejects(service.protectionAudit({ limit: 101 }, admin), { code: "INVALID_INPUT" });
  assert.equal(calls, 0);
  assert.deepEqual(await service.protectionAudit({ limit: 10 }, admin), { items: [] });
  assert.equal(calls, 1);
});

test("administrator saves disabled connection, discovers without granting tools, approves subset and manages lifecycle", async () => {
  let discoveries = 0;
  const service = await fixture({
    discover: async () => {
      discoveries++;
      return candidates;
    },
  });
  assert.equal((await service.save(input(), admin)).connections[0].enabled, false);
  assert.equal(service.runtimeConfiguration().servers[0].approvals.length, 0);
  await assert.rejects(service.setEnabled("business-mcp", { revision: 1, enabled: true }, admin), {
    code: "MCP_CONFIGURATION_INVALID",
  });
  const found = await service.test("business-mcp", { revision: 1 }, admin);
  assert.equal(discoveries, 1);
  assert.ok(found.tools.every((t) => !t.approved));
  assert.equal(service.runtimeConfiguration().servers[0].enabled, false);
  const approved = await service.approve(
    "business-mcp",
    { revision: 1, discoveryId: found.discoveryId, toolNames: ["read_item"] },
    admin,
  );
  assert.equal(approved.connections[0].enabled, true);
  assert.deepEqual(
    approved.connections[0].approvals.map((t) => t.toolName),
    ["read_item"],
  );
  await assert.rejects(
    service.approve(
      "business-mcp",
      { revision: 2, discoveryId: found.discoveryId, toolNames: ["delete_item"] },
      admin,
    ),
  );
  await service.setEnabled("business-mcp", { revision: 2, enabled: false }, admin);
  await service.setEnabled("business-mcp", { revision: 3, enabled: true }, admin);
  await service.save(
    { ...input(4), endpoint: "https://different.example.com/mcp" },
    admin,
    "business-mcp",
  );
  assert.equal(service.list(admin).connections[0].enabled, false);
  assert.equal(service.list(admin).connections[0].approvals.length, 0);
  await service.remove("business-mcp", { revision: 5 }, admin);
  assert.deepEqual(service.runtimeConfiguration().servers, []);
});

test("all control-plane operations enforce administrator permissions", async () => {
  let calls = 0;
  const service = await fixture({
    discover: async () => {
      calls++;
      return candidates;
    },
  });
  assert.throws(() => service.list(user), { code: "FORBIDDEN" });
  for (const operation of [
    () => service.save(input(), user),
    () => service.test("missing", { revision: 0 }, user),
    () => service.approve("missing", {}, user),
    () => service.setEnabled("missing", {}, user),
    () => service.remove("missing", {}, user),
  ])
    await assert.rejects(operation, { code: "FORBIDDEN" });
  assert.equal(calls, 0);
});

test("credential profiles bind destination and hide environment references; public targets cannot request credentials", async () => {
  const environment = {
    MCP_AUTH_PROFILES: JSON.stringify([
      {
        id: "service-auth",
        label: "受控服务凭证",
        origin: "https://trusted.example.com",
        authentication: "bearer",
        bearerTokenEnv: "PRIVATE_SERVICE_SECRET",
      },
    ]),
    PRIVATE_SERVICE_SECRET: "never-expose-this",
  };
  const service = await fixture({ environment });
  await assert.rejects(service.save({ ...input(), bearerTokenEnv: "DEEPSEEK_API_KEY" }, admin), {
    code: "MCP_CONFIGURATION_INVALID",
  });
  await assert.rejects(service.save({ ...input(), endpoint: "http://127.0.0.1:8080/mcp" }, admin));
  await assert.rejects(service.save({ ...input(), authProfileId: "service-auth" }, admin), {
    code: "MCP_CONFIGURATION_INVALID",
  });
  await assert.rejects(
    service.save(
      {
        ...input(),
        endpoint: "https://user:password@trusted.example.com/mcp",
        authProfileId: "service-auth",
      },
      admin,
    ),
  );
  await service.save(
    { ...input(), endpoint: "https://trusted.example.com/mcp", authProfileId: "service-auth" },
    admin,
  );
  assert.equal(service.runtimeConfiguration().servers[0].bearerTokenEnv, "PRIVATE_SERVICE_SECRET");
  const serialized = JSON.stringify(service.list(admin));
  assert.equal(serialized.includes("PRIVATE_SERVICE_SECRET"), false);
  assert.equal(serialized.includes("never-expose-this"), false);
});

test("existing approved config is imported once and survives reopening; deleted connections are not reimported", async () => {
  const repository = new MemoryMcpConnectionRepository();
  const seed = () =>
    readHttpMcpDeploymentConfig({
      MCP_HTTP_SERVERS: JSON.stringify(
        [
          {
            serverId: input().serverId,
            endpoint: input().endpoint,
            name: "原有连接",
            enabled: true,
            authentication: "none",
            allowedHosts: ["mcp.example.com"],
            approvals: [
              {
                toolName: "read_item",
                schemaDigest: candidates[0].schemaDigest,
                riskLevel: "read",
              },
            ],
          },
        ],
      ),
    });
  const service = await fixture({ repository, seed });
  assert.equal(service.runtimeConfiguration().servers[0].approvals.length, 1);
  await service.remove("business-mcp", { revision: 0 }, admin);
  const reopened = await fixture({
    repository,
    seed: () => {
      throw Error("Must not read bootstrap again");
    },
  });
  assert.deepEqual(reopened.list(admin).connections, []);
  assert.equal(reopened.list(admin).revision, 1);
});

test("discovery approval is bound to principal, exact configuration, current revision and expiry", async () => {
  let now = 100000;
  const service = await fixture({ now: () => now });
  await service.save(input(), admin);
  const found = await service.test("business-mcp", { revision: 1 }, admin);
  const approval = { revision: 1, discoveryId: found.discoveryId, toolNames: ["delete_item"] };
  await assert.rejects(service.approve("business-mcp", approval, { ...admin, id: "other" }));
  await assert.rejects(
    service.approve("business-mcp", { ...approval, toolNames: ["invented"] }, admin),
  );
  now += 600001;
  await assert.rejects(service.approve("business-mcp", approval, admin));
  const fresh = await service.test("business-mcp", { revision: 1 }, admin);
  await service.save({ ...input(1), name: "已修改" }, admin, "business-mcp");
  await assert.rejects(
    service.approve("business-mcp", { ...approval, discoveryId: fresh.discoveryId }, admin),
    { code: "MCP_CONFIGURATION_CONFLICT" },
  );
});

test("late discovery cannot grant tools after removal, failures are sanitized, and failed persistence never publishes", async () => {
  let finish;
  const service = await fixture({
    discover: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  await service.save(input(), admin);
  const pending = service.test("business-mcp", { revision: 1 }, admin);
  await service.remove("business-mcp", { revision: 1 }, admin);
  finish(candidates);
  await assert.rejects(pending, { code: "MCP_CONFIGURATION_CONFLICT" });
  const broken = await fixture({
    discover: async () => {
      throw Error("secret-token-and-internal-address");
    },
  });
  await broken.save(input(), admin);
  await assert.rejects(
    broken.test("business-mcp", { revision: 1 }, admin),
    (error) => error.code === "MCP_CONNECTION_FAILED" && !error.message.includes("secret-token"),
  );
  const repository = new MemoryMcpConnectionRepository();
  const durable = await fixture({ repository });
  repository.save = async () => {
    throw Error("Database unavailable");
  };
  await assert.rejects(durable.save(input(), admin));
  assert.equal(durable.list(admin).revision, 0);
  assert.deepEqual(durable.runtimeConfiguration().servers, []);
});

test("HTTP management endpoints enforce auth, reject malformed input, persist edits and honor revision conflicts", async () => {
  const service = await fixture();
  const app = await createAgentApplication({
    model: new FakeStreamingChatModel({ responses: [] }),
  });
  const handler = createApiHandler({
    identity: app.identity,
    service: app.service,
    mcpManagement: service,
  });
  const request = (path = "", method = "GET", token = "mock-token-admin", payload) =>
    handler(
      new Request(`http://localhost/api/v1/mcp/connections${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      }),
    );
  try {
    assert.equal((await request("", "GET", "invalid")).status, 401);
    assert.equal((await request("", "GET", "mock-token-user-a")).status, 403);
    assert.equal((await request("", "POST", "mock-token-user-a", input())).status, 403);
    assert.equal((await request("", "POST", "mock-token-admin", input())).status, 201);
    assert.equal((await request("/business-mcp", "PUT", "mock-token-admin", input())).status, 409);
    const result = await request();
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.equal((await result.json()).connections[0].enabled, false);
    assert.equal(
      (
        await request("/business-mcp/state", "POST", "mock-token-admin", {
          revision: 1,
          enabled: true,
        })
      ).status,
      400,
    );
    const found = await (
      await request("/business-mcp/test", "POST", "mock-token-admin", { revision: 1 })
    ).json();
    assert.equal(
      (
        await request("/business-mcp/approval", "POST", "mock-token-admin", {
          revision: 1,
          discoveryId: found.discoveryId,
          toolNames: ["read_item"],
        })
      ).status,
      200,
    );
    assert.equal(
      (await request("/business-mcp", "DELETE", "mock-token-admin", { revision: 2 })).status,
      200,
    );
  } finally {
    await app.dispose();
  }
});
