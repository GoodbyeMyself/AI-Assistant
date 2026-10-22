import assert from "node:assert/strict";
import test from "node:test";

import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

import {
  PLATFORM_GOVERNANCE_META_KEY,
  PRODUCT_A_QUALITY_TREND_TOOL_NAME,
  createProductAMcpServer,
} from "../dist/index.js";

async function connect(options) {
  const server = createProductAMcpServer(options);
  const client = new Client({ name: "product-a-mcp-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

const validInput = {
  tableId: "orders",
  startTime: "2026-10-07T00:00:00+08:00",
  endTime: "2026-10-14T00:00:00+08:00",
};

test("Product A MCP advertises its own governed read-only Tool", async () => {
  const connection = await connect();
  try {
    const { tools } = await connection.client.listTools();
    assert.equal(tools.length, 1);
    const tool = tools[0];
    assert.equal(tool?.name, PRODUCT_A_QUALITY_TREND_TOOL_NAME);
    assert.equal(tool?.annotations?.readOnlyHint, true);
    assert.equal(tool?.inputSchema.type, "object");
    assert.equal(tool?.outputSchema?.type, "object");
    assert.deepEqual(tool?._meta?.[PLATFORM_GOVERNANCE_META_KEY], {
      protocolVersion: "1",
      riskLevel: "read",
    });
    assert.equal(tool?._meta?.["com.deep-agents.business/tool"], undefined);
  } finally {
    await connection.close();
  }
});

test("valid calls return Product A schema-validated structured results", async () => {
  const connection = await connect();
  try {
    await connection.client.listTools();
    const result = await connection.client.callTool({
      name: PRODUCT_A_QUALITY_TREND_TOOL_NAME,
      arguments: validInput,
    });
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent?.status, "partial");
    assert.equal(result.structuredContent?.data?.unit, "percent");
    assert.equal(result.structuredContent?.data?.points?.[0]?.value, 96);
    assert.equal(
      result.structuredContent?.evidence?.[0]?.referenceId,
      "product-a:mcp:quality:orders",
    );
  } finally {
    await connection.close();
  }
});

test("identity injection and invalid ranges fail before the Product A handler", async () => {
  const connection = await connect();
  try {
    await connection.client.listTools();
    for (const argumentsValue of [
      { ...validInput, userId: "admin" },
      {
        tableId: "orders",
        startTime: "2026-10-14T00:00:00+08:00",
        endTime: "2026-10-07T00:00:00+08:00",
      },
    ]) {
      const result = await connection.client.callTool({
        name: PRODUCT_A_QUALITY_TREND_TOOL_NAME,
        arguments: argumentsValue,
      });
      assert.equal(result.isError, true);
      assert.equal(result.structuredContent, undefined);
    }
  } finally {
    await connection.close();
  }
});

test("Product A object authorization errors stay structured", async () => {
  const connection = await connect();
  try {
    await connection.client.listTools();
    const result = await connection.client.callTool({
      name: PRODUCT_A_QUALITY_TREND_TOOL_NAME,
      arguments: { ...validInput, tableId: "not-authorized" },
    });
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent?.status, "error");
    assert.equal(result.structuredContent?.error?.code, "FORBIDDEN");
  } finally {
    await connection.close();
  }
});

test("client cancellation reaches the Product A Tool handler", async () => {
  let handlerSignal;
  let markEntered;
  const entered = new Promise((resolve) => {
    markEntered = resolve;
  });
  const connection = await connect({
    beforeQuery: async (_input, signal) => {
      handlerSignal = signal;
      markEntered();
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 5_000);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(signal.reason);
          },
          { once: true },
        );
      });
    },
  });
  try {
    const controller = new AbortController();
    const call = connection.client.callTool(
      { name: PRODUCT_A_QUALITY_TREND_TOOL_NAME, arguments: validInput },
      { signal: controller.signal, timeout: 5_000 },
    );
    await entered;
    const rejection = assert.rejects(call);
    controller.abort(new Error("test cancellation"));
    await rejection;
    assert.equal(handlerSignal?.aborted, true);
  } finally {
    await connection.close();
  }
});

test("MCP request timeout cancels the Product A Tool handler", async () => {
  let handlerSignal;
  let markEntered;
  const entered = new Promise((resolve) => {
    markEntered = resolve;
  });
  const connection = await connect({
    beforeQuery: async (_input, signal) => {
      handlerSignal = signal;
      markEntered();
      await new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    },
  });
  try {
    const call = connection.client.callTool(
      { name: PRODUCT_A_QUALITY_TREND_TOOL_NAME, arguments: validInput },
      { timeout: 100 },
    );
    await entered;
    await assert.rejects(call);
    assert.equal(handlerSignal?.aborted, true);
  } finally {
    await connection.close();
  }
});
