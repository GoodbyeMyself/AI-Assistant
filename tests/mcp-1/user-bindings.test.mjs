import assert from "node:assert/strict";
import test from "node:test";
import { McpCredentialCipher } from "../../apps/agent-server/dist/modules/mcp/accounts/crypto.js";
import {
  McpAccountBindings,
  bindingScope,
} from "../../apps/agent-server/dist/modules/mcp/accounts/service.js";
import { DynamicMcpRuntime } from "../../apps/agent-server/dist/composition/dynamic-mcp-runtime.js";
import { platformAccountsConfigSchema } from "../../apps/agent-server/dist/modules/identity/accounts/config.js";
const config = platformAccountsConfigSchema.parse({
  tenantId: "platform:test",
  browserOrigins: ["https://assistant.example"],
});
const server = (id) => ({
  serverId: id,
  endpoint: `https://${id}.example/mcp`,
  allowedHosts: [`${id}.example`],
  enabled: true,
  authentication: "current-user",
  localDemoHttp: false,
  approvals: [],
});
test("encrypted credentials cannot be moved between users, tenants, connections or grant versions", () => {
  const cipher = new McpCredentialCipher("a".repeat(64));
  const row = {
    tenant_id: "platform:a",
    user_id: "platform-user:a",
    server_id: "mcp-a",
    id: "grant-a",
    fingerprint: "target-a",
  };
  const ciphertext = cipher.encrypt(bindingScope(row), "test-only-business-token");
  assert.equal(cipher.decrypt(bindingScope(row), ciphertext), "test-only-business-token");
  assert.notEqual(cipher.encrypt(bindingScope(row), "test-only-business-token"), ciphertext);
  for (const [key, value] of Object.entries({
    tenant_id: "platform:b",
    user_id: "platform-user:b",
    server_id: "mcp-b",
    id: "grant-b",
    fingerprint: "target-b",
  }))
    assert.throws(() => cipher.decrypt(bindingScope({ ...row, [key]: value }), ciphertext));
  assert.throws(() =>
    new McpCredentialCipher("b".repeat(64)).decrypt(bindingScope(row), ciphertext),
  );
  const parts = ciphertext.split(".");
  parts[2] = (parts[2][0] === "A" ? "B" : "A") + parts[2].slice(1);
  assert.throws(() => cipher.decrypt(bindingScope(row), parts.join(".")));
});
test("legacy Product A credentials do not reach an added MCP or changed target", async () => {
  let targets = [{ server: server("mcp-a"), fingerprint: "original-a" }];
  let reads = 0;
  const legacy = {
    endpoint: "https://business.example/me",
    allowedOrigin: "https://business.example",
    cookieName: "business_token",
    tenantId: "business-a",
    localHttp: false,
    idPath: "id",
    displayNamePath: "name",
    rolePath: "role",
    statusPath: "status",
    activeStatus: "ACTIVE",
    adminRoles: [],
    browserOrigins: [],
  };
  const bindings = new McpAccountBindings(
    {},
    new McpCredentialCipher("a".repeat(64)),
    () => targets,
    config,
    async () => {},
    legacy,
  );
  assert.equal(
    await bindings.legacyCredentialFor("mcp-a", async () => {
      reads++;
      return "a-token";
    }),
    "a-token",
  );
  targets.push({ server: server("mcp-b"), fingerprint: "new-b" });
  await assert.rejects(
    bindings.legacyCredentialFor("mcp-b", async () => {
      reads++;
      return "a-token";
    }),
    { code: "MCP_AUTH_REQUIRED" },
  );
  targets = [{ server: server("mcp-a"), fingerprint: "replaced-a" }];
  await assert.rejects(
    bindings.legacyCredentialFor("mcp-a", async () => {
      reads++;
      return "a-token";
    }),
    { code: "MCP_AUTH_REQUIRED" },
  );
  assert.equal(reads, 1);
});
test("snapshots contain only the selected user's connections, even after another user's discovery", async () => {
  const connected = [];
  const runtime = new DynamicMcpRuntime(
    () => ({ secret: "test-secret-".repeat(8), servers: [server("mcp-a"), server("mcp-b")] }),
    undefined,
    async (cfg) => {
      const id = cfg.servers[0].serverId;
      connected.push(id);
      return {
        tools: [{ name: id }],
        serverStatuses: [],
        toolStatuses: [{ serverId: id }],
        loadSkills: async () => [],
        close: async () => {},
      };
    },
  );
  try {
    assert.deepEqual(
      (await runtime.snapshot(["mcp-a"])).tools.map((t) => t.name),
      ["mcp-a"],
    );
    assert.deepEqual(connected, ["mcp-a"]);
    assert.deepEqual(
      (await runtime.snapshot(["mcp-b"])).tools.map((t) => t.name),
      ["mcp-b"],
    );
    assert.deepEqual((await runtime.snapshot([])).tools, []);
    assert.deepEqual(
      (await runtime.snapshot(["mcp-a"])).tools.map((t) => t.name),
      ["mcp-a"],
    );
  } finally {
    await runtime.close();
  }
});

test("one MCP's invalid skills do not block another authorized MCP", async () => {
  const runtime = new DynamicMcpRuntime(
    () => ({ secret: "test-secret-".repeat(8), servers: [server("mcp-a"), server("mcp-b")] }),
    undefined,
    async (cfg) => {
      const id = cfg.servers[0].serverId;
      return {
        tools: [],
        serverStatuses: [],
        toolStatuses: [],
        loadSkills: async () => {
          if (id === "mcp-a") throw Error("Expired user authorization");
          return [{ serverId: id, name: "approved-skill" }];
        },
        close: async () => {},
      };
    },
  );
  try {
    const snapshot = await runtime.snapshot(["mcp-a", "mcp-b"]);
    assert.deepEqual(await snapshot.loadSkills({}), [
      { serverId: "mcp-b", name: "approved-skill" },
    ]);
  } finally {
    await runtime.close();
  }
});
