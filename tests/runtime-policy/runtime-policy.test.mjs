/** 验证 runtime-policy 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { AIMessage, HumanMessage } from "@langchain/core/messages";

import {
    createRuntimePolicyMiddleware,
    defaultAgentRuntimePolicy,
    resolveAgentRuntimePolicy,
} from "../../packages/agent-runtime/dist/index.js";
import { AnswerValidationError, validateAnswer } from "../../apps/agent-server/dist/index.js";

test("builds one summarizer and independent tool/model call guards", () => {
    const middleware = createRuntimePolicyMiddleware({}, defaultAgentRuntimePolicy);

    assert.deepEqual(
        middleware.map((entry) => entry.name),
        [
            "SensitiveDataGuard",
            "CurrentToolInventory",
            "SummarizationMiddleware",
            "ToolCallLimitMiddleware",
            "ModelCallLimitMiddleware",
        ],
    );
});

test("model guard rejects sensitive history before invocation and generated tool arguments before return", async () => {
    const guard = createRuntimePolicyMiddleware({}, defaultAgentRuntimePolicy)[0];
    const phone = ["138", "0000", "0000"].join("");
    assert.throws(() => guard.beforeModel({ messages: [new HumanMessage(phone)] }));
    let invoked = false;
    await assert.rejects(
        guard.wrapModelCall({ messages: [new HumanMessage(phone)] }, async () => {
            invoked = true;
            return new AIMessage("ok");
        }),
    );
    assert.equal(invoked, false);
    await assert.rejects(
        guard.wrapModelCall(
            { messages: [new HumanMessage("query")] },
            async () =>
                new AIMessage({
                    content: "",
                    tool_calls: [{ id: "call", name: "query", args: { phone }, type: "tool_call" }],
                }),
        ),
    );
});

test("resolves one immutable runtime policy with governed defaults", () => {
    const policy = resolveAgentRuntimePolicy({
        limits: { maxToolCallsPerRun: 4 },
    });

    assert.equal(policy.limits.maxToolCallsPerRun, 4);
    assert.equal(policy.limits.maxModelCallsPerRun, 10);
    assert.equal(policy.limits.recursionLimit, 256);
    assert.equal(policy.contextCompression.triggerTokens, 40_000);
    assert.equal(policy.answerValidation.requireEvidenceForBusinessResults, true);
    assert.equal(Object.isFrozen(policy), true);
    assert.equal(Object.isFrozen(policy.limits), true);
});

test("rejects unknown runtime policy fields", () => {
    assert.throws(
        () => resolveAgentRuntimePolicy({ limits: { unexpectedLimit: 1 } }),
        /unrecognized|unexpectedLimit/i,
    );
});

test("releases a validated evidence-backed answer", () => {
    const checked = [];
    const answer = validateAnswer(
        {
            text: "The observed quality score is supported by the attached evidence.",
            evidenceRefs: ["ev-1", "ev-1"],
            capabilityStatuses: ["success"],
        },
        defaultAgentRuntimePolicy.answerValidation,
        (referenceId) => checked.push(referenceId),
    );

    assert.deepEqual(checked, ["ev-1"]);
    assert.deepEqual(answer.evidenceRefs, ["ev-1"]);
    assert.equal(answer.partial, false);
});

test("fails closed when a business result has no evidence", () => {
    assert.throws(
        () =>
            validateAnswer(
                {
                    text: "A factual business answer without evidence.",
                    evidenceRefs: [],
                    capabilityStatuses: ["success"],
                },
                defaultAgentRuntimePolicy.answerValidation,
                () => undefined,
            ),
        (error) => error instanceof AnswerValidationError && error.code === "EVIDENCE_REQUIRED",
    );
});

test("fails closed when an evidence reference is not authorized for the run", () => {
    assert.throws(
        () =>
            validateAnswer(
                {
                    text: "An answer with a forged evidence reference.",
                    evidenceRefs: ["ev-other-run"],
                    capabilityStatuses: ["success"],
                },
                defaultAgentRuntimePolicy.answerValidation,
                () => {
                    throw new Error("not found");
                },
            ),
        (error) => error instanceof AnswerValidationError && error.code === "EVIDENCE_INVALID",
    );
});

test("adds a server-controlled disclosure to partial results", () => {
    const answer = validateAnswer(
        {
            text: "Only part of the requested period was returned.",
            evidenceRefs: ["ev-2"],
            capabilityStatuses: ["partial"],
        },
        defaultAgentRuntimePolicy.answerValidation,
        () => undefined,
    );

    assert.equal(answer.partial, true);
    assert.match(answer.text, /Data limitation \/ 数据限制/);
});

test("answer citations cannot create evidence or reference another run", () => {
    const answer = validateAnswer(
        {
            text: "事实[[evidence:mcp_current]]；旧记录[[evidence:mcp_previous]]；伪造[[evidence:made-up]]。",
            evidenceRefs: ["mcp_current"],
            capabilityStatuses: ["success"],
        },
        defaultAgentRuntimePolicy.answerValidation,
        () => undefined,
    );
    assert.equal(answer.text, "事实[[evidence:mcp_current]]；旧记录；伪造。");
    assert.deepEqual(answer.evidenceRefs, ["mcp_current"]);
});

test("current tool inventory reaches the model despite historical unavailable-tool answers", async () => {
    const { createAgentRuntime } = await import("../../packages/agent-runtime/dist/index.js");
    const { FakeStreamingChatModel } = await import("@langchain/core/utils/testing");
    const { tool } = await import("@langchain/core/tools");
    const read = tool(async () => "read-result", {
        name: "approved_read",
        description: "Approved read",
        schema: { type: "object", properties: {}, additionalProperties: false },
    });
    for (const tools of [[], [read]]) {
        let received;
        const agent = createAgentRuntime({
            model: new FakeStreamingChatModel({ responses: [new AIMessage("done")] }),
            tools,
        });
        const result = await agent.invoke(
            {
                messages: [
                    new HumanMessage("Old query"),
                    new AIMessage("No MCP tools were available."),
                    new HumanMessage("Query again"),
                ],
            },
            {
                context: {
                    executionContextId: "inventory-test",
                    contextSnapshotId: "snapshot-test",
                },
                callbacks: [
                    {
                        /** 处理Chat模型起始。 */
                        handleChatModelStart(_model, messages) {
                            received = messages[0];
                        },
                    },
                ],
            },
        );
        assert.ok(
            !result.messages.some(
                (m) =>
                    m.getType() === "system" && m.text.includes("Current invocation tool names:"),
            ),
        );
        const system = received
            .filter((m) => m.getType() === "system")
            .map((m) => m.text)
            .join("\n");
        assert.ok(system.includes("Current invocation tool names:"));
        assert.equal(system.includes("approved_read"), tools.length > 0);
        assert.ok(
            received.some(
                (m) => m.getType() === "ai" && m.content === "No MCP tools were available.",
            ),
        );
    }
});
