/** 验证查询证据的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { AIMessage, ToolMessage } from "@langchain/core/messages";
import {
    createMcpLangChainTools,
    discoverMcpTools,
    MCP_QUERY_EVIDENCE_ARTIFACT,
} from "../../packages/mcp-client-runtime/dist/index.js";
import {
    AgentRunner,
    AgentService,
    InMemoryAgentStore,
} from "../../apps/agent-server/dist/index.js";
import { createStatisticsTool } from "../../apps/agent-server/dist/modules/session/execution/statistics-tool.js";
const require = createRequire(new URL("../../apps/agent-server/package.json", import.meta.url));
const { ToolNode } = require("@langchain/langgraph/prebuilt");
const principal = {
    id: "viewer",
    tenantId: "tenant",
    displayName: "Viewer",
    permissionScopes: [],
    authorizedObjectIds: [],
    authorizationRef: "mock-auth:viewer",
};

/** 通过真实 ToolNode 和 Runner 驱动合成 MCP 与模型输出。 */
async function fixture(
    result = { items: [{ id: 1, name: "Visible record" }], total: 1 },
    {
        toolResponse,
        retry = false,
        skipTool = false,
        draft = "查询返回 1 条记录。",
        message = "查询记录",
        publishCount,
    } = {},
) {
    let toolCalls = 0;
    const client = {
        listTools: async () => ({
            tools: [
                {
                    name: "list_records",
                    description: "List records",
                    inputSchema: { type: "object", properties: {}, additionalProperties: false },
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
        callTool: async () => {
            toolCalls++;
            return toolResponse && (!retry || toolCalls === 1)
                ? toolResponse
                : { content: [], structuredContent: result };
        },
        close: async () => {},
    };
    const candidates = await discoverMcpTools(client, { serverId: "system-a" });
    const tools = createMcpLangChainTools({ client, approvedTools: candidates });
    const store = new InMemoryAgentStore();
    const session = store.createSession(principal, "standalone", "Evidence test");
    const snapshotId = crypto.randomUUID();
    store.saveSnapshot({
        id: snapshotId,
        version: 1,
        ownerId: principal.id,
        tenantId: principal.tenantId,
        mode: "standalone",
        capturedAt: new Date().toISOString(),
        context: {
            user: { id: principal.id, displayName: principal.displayName },
            permissions: { scopes: [] },
        },
    });
    const agent = {
        stream: async (_input, config) => {
            if (skipTool) {
                return (async function* () {
                    yield [[], [new AIMessage(draft)]];
                })();
            }
            const call = new AIMessage({
                content: "",
                tool_calls: [{ name: tools[0].name, args: {}, id: "query-1", type: "tool_call" }],
            });
            const node = new ToolNode(tools);
            let output = await node.invoke({ messages: [call] }, config);
            const failed = retry ? output.messages[0] : undefined;
            let retryCall;
            if (retry) {
                assert.equal(failed.status, "error");
                retryCall = new AIMessage({
                    content: "",
                    tool_calls: [
                        { name: tools[0].name, args: {}, id: "query-2", type: "tool_call" },
                    ],
                });
                output = await node.invoke({ messages: [retryCall] }, config);
            }
            const reference =
                output.messages[0].artifact?.[MCP_QUERY_EVIDENCE_ARTIFACT]?.evidence.referenceId;
            if (toolResponse && !retry) {
                assert.equal(reference, undefined);
                return (async function* () {
                    yield [[], [call]];
                    yield [[], [output.messages[0]]];
                    yield [[], [new AIMessage(draft)]];
                })();
            }
            assert.ok(reference);
            assert.ok(output.messages[0].content.includes(`[[evidence:${reference}]]`));
            return (async function* () {
                yield [[], [call]];
                if (failed && retryCall) {
                    yield [[], [failed]];
                    yield [[], [retryCall]];
                }
                const original = output.messages[0];
                yield [
                    [],
                    [
                        new ToolMessage({
                            content: original.content,
                            tool_call_id: "historical-call",
                            name: original.name,
                            artifact: {
                                [MCP_QUERY_EVIDENCE_ARTIFACT]: {
                                    ...original.artifact[MCP_QUERY_EVIDENCE_ARTIFACT],
                                    runId: crypto.randomUUID(),
                                },
                            },
                        }),
                    ],
                ];
                yield [[], [output.messages[0]]];
                if (publishCount) {
                    const statisticsTool = createStatisticsTool();
                    const countCall = new AIMessage({
                        content: "",
                        tool_calls: [
                            {
                                id: "count-publication",
                                name: statisticsTool.name,
                                args: {
                                    sourceReferenceId: reference,
                                    rowsPath: [publishCount],
                                    operation: "count",
                                    publishCount: true,
                                },
                            },
                        ],
                    });
                    const count = await new ToolNode([statisticsTool]).invoke(
                        { messages: [output.messages[0], countCall] },
                        config,
                    );
                    yield [[], [countCall]];
                    yield [[], [count.messages[0]]];
                }
                yield [[], [new AIMessage(`${draft}[[evidence:${reference}]]`)]];
            })();
        },
    };
    const runner = new AgentRunner(agent, store);
    let current = result;
    let denied = false;
    let reads = 0;
    const service = new AgentService(store, {}, runner, undefined, async (query, identity) => {
        reads++;
        assert.equal(query.toolName, "list_records");
        assert.equal(identity.id, principal.id);
        if (denied) throw Error("Denied by original business API");
        return current;
    });
    const run = await service.createRun(
        session.id,
        { message, contextSnapshotId: snapshotId, clientRequestId: "query-once" },
        principal,
    );
    await runner.wait(run.id);
    return {
        run,
        runner,
        service,
        store,
        session,
        result,
        reads: () => reads,
        toolCalls: () => toolCalls,
        change: () => {
            current = { items: [], total: 0 };
        },
        revoke: () => {
            denied = true;
        },
    };
}

test("Mock MCP results and evidence rechecks use the same protected representation", async () => {
    const phone = ["138", "0000", "0000"].join("");
    const email = ["alice", "example.com"].join("@");
    const f = await fixture({ items: [{ phone, email }], total: 1 });
    const answer = f.store.listMessages(f.session.id, principal).at(-1);
    assert.equal(answer.evidenceRefs.length, 1);
    const evidence = await f.service.resolveEvidence(answer.evidenceRefs[0], principal);
    assert.equal(evidence.verification, "matched");
    assert.equal(evidence.execution.sensitivePolicyVersion, "sensitive-v1");
    assert.deepEqual(evidence.result.items[0], { phone: "138****0000", email: "a***@example.com" });
    assert.ok(!JSON.stringify(evidence).includes(phone));
    assert.ok(!JSON.stringify(evidence).includes(email));
    await f.runner.close();
});

test("actual ToolNode artifact produces run-bound provenance and reauthorizes result details", async () => {
    const f = await fixture();
    assert.equal(f.store.requireRun(f.run.id, principal).status, "completed");
    const answer = f.store.listMessages(f.session.id, principal).at(-1);
    assert.equal(answer.evidenceRefs.length, 1);
    const reference = answer.evidenceRefs[0];
    assert.ok(answer.content.includes(`[[evidence:${reference}]]`));
    const evidence = await f.service.resolveEvidence(reference, principal);
    assert.equal(evidence.execution.serverId, "system-a");
    assert.equal(evidence.verification, "matched");
    assert.deepEqual(evidence.result, f.result);
    assert.equal(evidence.query, undefined);
    assert.equal(evidence.execution.arguments, undefined);
    assert.match(evidence.execution.resultDigest, /^[a-f0-9]{64}$/);
    assert.equal(f.reads(), 1);
    await assert.rejects(f.service.resolveEvidence(reference, { ...principal, id: "other" }));
    assert.equal(f.reads(), 1);
    f.revoke();
    await assert.rejects(
        f.service.resolveEvidence(reference, principal),
        (error) => error.code === "EVIDENCE_UNAVAILABLE",
    );
    await f.runner.close();
});

test("changed source results cannot be presented as matching historical evidence", async () => {
    const f = await fixture();
    const reference = f.store.listMessages(f.session.id, principal).at(-1).evidenceRefs[0];
    f.change();
    await assert.rejects(
        f.service.resolveEvidence(reference, principal),
        (error) => error.code === "EVIDENCE_CHANGED",
    );
    f.store.deleteSession(f.session.id, principal);
    await assert.rejects(f.service.resolveEvidence(reference, principal));
    await f.runner.close();
});

const unsupportedClaim = "当前共有 999 条记录。";

for (const [scenario, toolResponse] of [
    [
        "permission denial",
        {
            isError: true,
            content: [],
            _meta: {
                "com.deep-agents.platform/public-error": {
                    code: "FORBIDDEN",
                    message: "当前用户无权读取记录。",
                },
            },
        },
    ],
    ["missing structured result", { content: [] }],
]) {
    test(`Mock: ${scenario} replaces the unsupported draft with a server explanation`, async (t) => {
        const f = await fixture(undefined, { toolResponse, draft: unsupportedClaim });
        t.after(() => f.runner.close());
        assert.equal(f.toolCalls(), 1);
        const events = f.store.listEvents(f.run.id, principal);
        assert.ok(events.some((event) => event.type === "tool.failed"));
        assert.equal(f.store.requireRun(f.run.id, principal).status, "completed");
        const answer = f.store.listMessages(f.session.id, principal).at(-1);
        assert.equal(answer.role, "assistant");
        assert.match(answer.content, /未取得可引用的结果/);
        assert.ok(!answer.content.includes(unsupportedClaim));
        const published = events.filter((event) => event.type === "message.delta");
        assert.equal(published.length, 1);
        assert.equal(published[0].data.delta, answer.content);
        assert.deepEqual(answer.evidenceRefs, []);
    });
}

test("Mock baseline: a factual draft can be released without a Tool call", async (t) => {
    const f = await fixture(undefined, { skipTool: true, draft: unsupportedClaim });
    t.after(() => f.runner.close());
    assert.equal(f.toolCalls(), 0);
    assert.equal(f.store.requireRun(f.run.id, principal).status, "completed");
    const answer = f.store.listMessages(f.session.id, principal).at(-1);
    assert.equal(answer.role, "assistant");
    assert.equal(answer.content, unsupportedClaim);
    assert.deepEqual(answer.evidenceRefs, []);
});

test("Mock: an explicit current-data question cannot publish a repeated unqueried count", async (t) => {
    const f = await fixture(undefined, {
        message: "当前有多少条记录？",
        skipTool: true,
        draft: unsupportedClaim,
    });
    t.after(() => f.runner.close());
    const answer = f.store.listMessages(f.session.id, principal).at(-1);
    assert.equal(answer.role, "assistant");
    assert.match(answer.content, /未取得可用于确认数量/);
    assert.deepEqual(answer.evidenceRefs, []);
});

test("Mock: the server counts returned rows instead of publishing the model count", async (t) => {
    const f = await fixture(
        { items: [{ id: 1 }], total: 50 },
        {
            message: "我现在能看到多少个数据源？",
            draft: unsupportedClaim,
        },
    );
    t.after(() => f.runner.close());
    const answer = f.store.listMessages(f.session.id, principal).at(-1);
    assert.equal(answer.evidenceRefs.length, 1);
    assert.equal(answer.content, `本次查询返回 1 条记录。[[evidence:${answer.evidenceRefs[0]}]]`);
});

test("Structured publication ignores a contradictory draft and rejects an invalid rows path", async (t) => {
    for (const rowsPath of ["items", "missing"]) {
        const f = await fixture(undefined, { publishCount: rowsPath, draft: unsupportedClaim });
        t.after(() => f.runner.close());
        const answer = f.store.listMessages(f.session.id, principal).at(-1);
        assert.equal(answer.role, "assistant");
        assert.equal(
            answer.content,
            rowsPath === "items"
                ? `本次查询返回 1 条记录。[[evidence:${answer.evidenceRefs[0]}]]`
                : "本次未取得可用于确认数量的查询结果。",
        );
    }
});

test("Mock: a rows envelope publishes the returned count with its query reference", async (t) => {
    for (const rows of [[{ id: 1 }, { id: 2 }], []]) {
        const f = await fixture(
            { rows, total: 50 },
            { message: "我现在有几个项目", draft: unsupportedClaim },
        );
        t.after(() => f.runner.close());
        const answer = f.store.listMessages(f.session.id, principal).at(-1);
        assert.equal(answer.evidenceRefs.length, 1);
        assert.equal(
            answer.content,
            `本次查询返回 ${rows.length} 条记录。[[evidence:${answer.evidenceRefs[0]}]]`,
        );
        assert.equal(
            (await f.service.resolveEvidence(answer.evidenceRefs[0], principal)).verification,
            "matched",
        );
    }
});

test("Mock baseline: a valid reference does not verify the claim it accompanies", async (t) => {
    const f = await fixture(undefined, { draft: unsupportedClaim });
    t.after(() => f.runner.close());
    assert.equal(f.store.requireRun(f.run.id, principal).status, "completed");
    const answer = f.store.listMessages(f.session.id, principal).at(-1);
    assert.equal(answer.evidenceRefs.length, 1);
    assert.equal(answer.content, `${unsupportedClaim}[[evidence:${answer.evidenceRefs[0]}]]`);
    const evidence = await f.service.resolveEvidence(answer.evidenceRefs[0], principal);
    assert.equal(evidence.verification, "matched");
    assert.equal(evidence.result.total, 1);
});

test("Mock: successful retry keeps the evidenced answer after a failed call", async (t) => {
    const f = await fixture(undefined, {
        retry: true,
        toolResponse: { isError: true, content: [] },
    });
    t.after(() => f.runner.close());
    assert.equal(f.toolCalls(), 2);
    const events = f.store.listEvents(f.run.id, principal);
    assert.ok(events.some((event) => event.type === "tool.failed"));
    assert.ok(events.some((event) => event.type === "tool.completed"));
    const answer = f.store.listMessages(f.session.id, principal).at(-1);
    assert.equal(answer.evidenceRefs.length, 1);
    assert.match(answer.content, /^查询返回 1 条记录。/);
});

test("Mock: partial MCP payload retains its evidenced answer after a failed call", async (t) => {
    const f = await fixture(
        { items: [{ id: 1 }], total: 1, status: "partial" },
        { retry: true, toolResponse: { isError: true, content: [] } },
    );
    t.after(() => f.runner.close());
    const answer = f.store.listMessages(f.session.id, principal).at(-1);
    assert.equal(answer.evidenceRefs.length, 1);
    assert.match(answer.content, /^查询返回 1 条记录。/);
    const evidence = await f.service.resolveEvidence(answer.evidenceRefs[0], principal);
    assert.equal(evidence.result.status, "partial");
});
