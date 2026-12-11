/** 验证 sensitive-data 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import {
    assertSensitiveInputSafe,
    protectSensitiveOutput,
    SensitiveDataError,
} from "../../packages/contracts/dist/index.js";
import {
    createMcpLangChainTools,
    discoverMcpTools,
} from "../../packages/mcp-client-runtime/dist/index.js";

const phone = ["138", "0000", "0000"].join("");
const email = ["alice", "example.com"].join("@");
const identity = ["110105", "19491231", "002X"].join("");

test("structured and free-text personal data are protected without changing counters", () => {
    const result = protectSensitiveOutput({
        items: [
            { phone, email, idCard: identity, note: `Contact ${phone}, ${email}, ${identity}` },
        ],
        tokenCount: 42,
    });
    assert.deepEqual(result, {
        items: [
            {
                phone: "138****0000",
                email: "a***@example.com",
                note: "Contact 138****0000, a***@example.com, [证件号已移除]",
            },
        ],
        tokenCount: 42,
    });
    assert.deepEqual(protectSensitiveOutput(result), result);
    assert.throws(() => assertSensitiveInputSafe({ phone }), SensitiveDataError);
    assert.doesNotThrow(() => assertSensitiveInputSafe(result));
    assert.throws(
        () => protectSensitiveOutput({ password: "synthetic-value" }),
        SensitiveDataError,
    );
    assert.throws(() => protectSensitiveOutput({ phone: 13800000000 }), SensitiveDataError);
    assert.throws(() => protectSensitiveOutput({ email: "not-an-email" }), SensitiveDataError);
});

test("untrusted object keys cannot alter the output prototype", () => {
    const source = JSON.parse('{"__proto__":{"polluted":true}}');
    const result = protectSensitiveOutput(source);
    assert.equal(Object.prototype.polluted, undefined);
    assert.equal(Object.hasOwn(result, "__proto__"), true);
});

test("Mock MCP output is protected before reaching the agent, credentials fail closed", async () => {
    let result = { phone, email, idCard: identity };
    const client = {
        listTools: async () => ({
            tools: [
                {
                    name: "list_records",
                    description: "List records",
                    inputSchema: { type: "object", properties: {} },
                    outputSchema: { type: "object", properties: {}, additionalProperties: true },
                    annotations: { readOnlyHint: true },
                    _meta: {
                        "com.deep-agents.platform/governance": {
                            protocolVersion: "1",
                            riskLevel: "read",
                        },
                    },
                },
            ],
        }),
        callTool: async () => ({ content: [], structuredContent: result }),
        close: async () => {},
    };
    const candidates = await discoverMcpTools(client, { serverId: "test" });
    const [tool] = createMcpLangChainTools({ client, approvedTools: candidates });
    const output = JSON.stringify(await tool.invoke({}));
    assert.ok(output.includes("138****0000"));
    assert.ok(!output.includes(phone));
    assert.ok(!output.includes(email));
    assert.ok(!output.includes(identity));
    result = { token: "synthetic-secret" };
    await assert.rejects(tool.invoke({}), (error) => !String(error).includes("synthetic-secret"));
});
