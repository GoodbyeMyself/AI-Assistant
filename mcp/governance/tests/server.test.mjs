/** 验证 server 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
process.env.GOVERNANCE_MCP_TOOLS_DIR = fileURLToPath(new URL("../tools/", import.meta.url));
const { createGovernanceMcpServer } = await import("../dist/index.js");
test("only reviewed microservice tools, no legacy mock tools", async () => {
    const server = createGovernanceMcpServer();
    const client = new Client({ name: "test", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    try {
        await Promise.all([server.connect(b), client.connect(a)]);
        const { tools } = await client.listTools();
        assert.equal(tools.length, 23);
        assert.equal(tools.filter((t) => t.annotations.readOnlyHint).length, 11);
        assert.equal(tools.filter((t) => t.annotations.destructiveHint).length, 4);
        const denied = await client.callTool({ name: "get_workbench_overview", arguments: {} });
        assert.equal(denied.isError, true);
    } finally {
        await client.close();
        await server.close();
    }
});
