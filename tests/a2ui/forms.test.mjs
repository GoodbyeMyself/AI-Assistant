/** 验证forms的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { AIMessage } from "@langchain/core/messages";
import {
    a2uiFormInputSchema,
    a2uiFormSchema,
    createA2uiForm,
    validateFormValues,
    initialAgUiProjectionState,
    projectAssistantEventToAgUi,
} from "../../packages/contracts/dist/index.js";
import { createMcpLangChainTools } from "../../packages/mcp-client-runtime/dist/index.js";
import { collectMcpToolForm } from "../../apps/agent-server/dist/modules/mcp/tool-form.js";
import { requireMcpToolConfirmation } from "../../apps/agent-server/dist/modules/mcp/tool-confirmation.js";
import {
    AgentRunner,
    AgentService,
    InMemoryAgentStore,
    ServiceError,
    createApiHandler,
} from "../../apps/agent-server/dist/index.js";
import {
    chatReducer,
    initialChatState,
} from "../../packages/assistant-ui/dist/chat/state/store.js";
import { A2uiFormCard } from "../../packages/assistant-ui/dist/chat/approvals/A2uiFormCard.js";

const require = createRequire(new URL("../../apps/agent-server/package.json", import.meta.url));
const uiRequire = createRequire(
    new URL("../../packages/assistant-ui/package.json", import.meta.url),
);
const { createElement } = uiRequire("react");
const { renderToStaticMarkup } = uiRequire("react-dom/server");
const { StateGraph, MessagesAnnotation, MemorySaver, START, END } = require("@langchain/langgraph");
const { ToolNode } = require("@langchain/langgraph/prebuilt");
const schema = {
    type: "object",
    additionalProperties: false,
    "x-a2ui-form": { version: 1, title: "Create record" },
    required: ["label", "category"],
    properties: {
        label: { type: "string", title: "Label", minLength: 1, maxLength: 40 },
        category: { type: "string", enum: ["A", "B"] },
        notes: { type: "string", maxLength: 500 },
    },
};
const principal = {
    id: "form-user",
    tenantId: "form-tenant",
    displayName: "Form user",
    permissionScopes: [],
    authorizedObjectIds: [],
    authorizationRef: "mock-auth:form-user",
};
const valid = { label: "Example", category: "A" };
test("embedded form renders without native form submission, retaining an accessible form and action button", () => {
    const form = createA2uiForm(
        a2uiFormInputSchema.parse(schema),
        {
            surfaceId: "sandbox-form",
            serverId: "test-mcp",
            toolName: "create_record",
            schemaDigest: "a".repeat(64),
        },
        valid,
    );
    const html = renderToStaticMarkup(
        createElement(A2uiFormCard, {
            approval: { id: "input", runId: "run", reason: "a2ui_form", status: "pending", form },
            onDecision: () =>
                assert.fail("Rendering must not submit or execute a business action."),
        }),
    );
    // The host intentionally omits sandbox allow-forms. Native submission is forbidden even with JS handlers.
    assert.doesNotMatch(html, /<form\b/i);
    assert.doesNotMatch(html, /<button\b[^>]*\btype="submit"/i);
    assert.match(html, /role="form"/);
    assert.match(html, /提交并核对/);
    assert.match(html, /Example/);
});

/** 提供表单事件。 */
function formEvent(form, values = valid) {
    return {
        action: {
            name: "submit",
            sourceComponentId: "submit",
            surfaceId: form.surfaceId,
            timestamp: new Date().toISOString(),
            context: { values },
        },
    };
}

/** 提供fixture。 */
function fixture(toolResult = { content: [], structuredContent: { ok: true } }) {
    const calls = [];
    const definition = {
        name: "create_record",
        description: "Create a record",
        inputSchema: schema,
        outputSchema: { type: "object", properties: { ok: { type: "boolean" } } },
    };
    const tool = {
        serverId: "test-mcp",
        name: definition.name,
        description: definition.description,
        inputSchema: schema,
        outputSchema: definition.outputSchema,
        riskLevel: "write",
        schemaDigest: "a".repeat(64),
        definition,
    };
    const client = {
        callTool: async (request) => {
            calls.push(request);
            return toolResult;
        },
    };
    const tools = createMcpLangChainTools({
        client,
        approvedTools: [tool],
        approveWrite: requireMcpToolConfirmation,
        collectForm: collectMcpToolForm,
    });
    const graph = new StateGraph(MessagesAnnotation)
        .addNode("request", () => ({
            messages: [
                new AIMessage({
                    content: "",
                    tool_calls: [
                        { name: tools[0].name, args: {}, id: "form-call-1", type: "tool_call" },
                    ],
                }),
            ],
        }))
        .addNode("tools", new ToolNode(tools, { handleToolErrors: false }))
        .addNode("answer", () => ({ messages: [new AIMessage("操作已完成。")] }))
        .addEdge(START, "request")
        .addEdge("request", "tools")
        .addEdge("tools", "answer")
        .addEdge("answer", END)
        .compile({ checkpointer: new MemorySaver() });
    const store = new InMemoryAgentStore();
    const runner = new AgentRunner(graph, store);
    const service = new AgentService(store, {}, runner);
    const session = store.createSession(principal, "standalone", "Form test");
    const snapshotId = crypto.randomUUID();
    store.saveSnapshot({
        id: snapshotId,
        version: 1,
        ownerId: principal.id,
        tenantId: principal.tenantId,
        mode: "standalone",
        capturedAt: new Date().toISOString(),
        context: { user: { id: principal.id }, permissions: { scopes: [] } },
    });
    const identity = {
        authenticate: async (authorization) => {
            if (authorization === "Bearer a") return principal;
            if (authorization === "Bearer b") return { ...principal, id: "other-user" };
            if (authorization === "Bearer c") return { ...principal, tenantId: "other-tenant" };
            throw new ServiceError("UNAUTHENTICATED", "Authentication required.", 401);
        },
    };
    return {
        tool,
        client,
        calls,
        graph,
        store,
        runner,
        service,
        session,
        snapshotId,
        handler: createApiHandler({ identity, service }),
    };
}

/** 启动当前状态。 */
async function start(f) {
    const run = await f.service.createRun(
        f.session.id,
        {
            message: "Create a record",
            contextSnapshotId: f.snapshotId,
            clientRequestId: crypto.randomUUID(),
        },
        principal,
    );
    await f.runner.wait(run.id);
    assert.equal(f.store.requireRun(run.id, principal).status, "interrupted");
    return f.store.listPendingInterrupts(f.session.id, principal)[0];
}

/** 请求当前状态。 */
function request(f, path, body, token = "a") {
    return f.handler(
        new Request(`http://localhost/api/v1${path}`, {
            method: body === undefined ? "GET" : "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
    );
}

/** 提供响应。 */
function response(pending, values = valid, clientRequestId = crypto.randomUUID()) {
    return {
        interruptId: pending.id,
        status: "resolved",
        payload: { form: formEvent(pending.form, values) },
        clientRequestId,
    };
}

test("restricted A2UI catalog rejects unsupported schemas, credentials, scripts and invalid values", () => {
    const parsed = a2uiFormInputSchema.parse(schema);
    assert.deepEqual(validateFormValues(parsed, valid), valid);
    for (const values of [
        { category: "A" },
        { ...valid, category: "C" },
        { ...valid, label: "x".repeat(41) },
        { ...valid, approved: true },
        { ...valid, label: {} },
    ])
        assert.throws(() => validateFormValues(parsed, values));
    assert.throws(() =>
        a2uiFormInputSchema.parse({
            ...schema,
            required: ["password"],
            properties: { password: { type: "string" } },
        }),
    );
    assert.throws(() =>
        a2uiFormInputSchema.parse({
            ...schema,
            required: ["label"],
            properties: { label: { type: "object" } },
        }),
    );
    assert.throws(() =>
        a2uiFormInputSchema.parse({
            ...schema,
            required: ["label"],
            properties: { label: { type: "string", $ref: "https://example.com" } },
        }),
    );
    const form = createA2uiForm(
        parsed,
        {
            surfaceId: "surface-1",
            serverId: "test-mcp",
            toolName: "create_record",
            schemaDigest: "a".repeat(64),
        },
        {},
    );
    const injected = structuredClone(form);
    injected.messages[1].updateComponents.components.push({
        id: "script",
        component: "HTML",
        html: "<script />",
    });
    assert.throws(() => a2uiFormSchema.parse(injected));
    const cycle = structuredClone(form);
    cycle.messages[1].updateComponents.components[0].children.push("root");
    assert.throws(() => a2uiFormSchema.parse(cycle));
    const otherSurface = structuredClone(form);
    otherSurface.messages[2].updateDataModel.surfaceId = "other";
    assert.throws(() => a2uiFormSchema.parse(otherSurface));
    const intersection = a2uiFormInputSchema.parse({
        ...schema,
        properties: {
            ...schema.properties,
            category: {
                allOf: [
                    { type: "string", maxLength: 50 },
                    { type: "string", enum: ["A", "B"] },
                ],
            },
        },
    });
    assert.equal(intersection.properties.category.type, "string");
});

test("real LangGraph flow waits for input, then a separate approval, and executes submitted parameters once", async () => {
    const f = fixture();
    const pending = await start(f);
    assert.equal(pending.reason, "a2ui_form");
    assert.equal(f.calls.length, 0);
    const body = response(pending);
    const submitted = await request(f, `/runs/${pending.runId}/resume`, body);
    assert.equal(submitted.status, 202);
    const run = await submitted.json();
    await f.runner.wait(run.runId);
    assert.equal(f.calls.length, 0);
    const approval = f.store.listPendingInterrupts(f.session.id, principal)[0];
    assert.equal(approval.reason, "mcp_business_write");
    assert.equal(approval.form, undefined);
    assert.match(approval.message, /Example/);
    const repeated = await request(f, `/runs/${pending.runId}/resume`, body);
    assert.equal((await repeated.json()).runId, run.runId);
    const approved = await request(f, `/runs/${approval.runId}/resume`, {
        interruptId: approval.id,
        status: "resolved",
        payload: { approved: true },
        clientRequestId: "confirm-once",
    });
    assert.equal(approved.status, 202);
    const final = await approved.json();
    await f.runner.wait(final.runId);
    assert.equal(f.store.requireRun(final.runId, principal).status, "completed");
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.calls[0].arguments, valid);
    assert.match(f.calls[0]._meta["com.deep-agents.platform/write-key"], /^[a-f0-9]{64}$/);
    const checkpoint = await f.graph.getState({ configurable: { thread_id: f.session.threadId } });
    const toolMessage = checkpoint.values.messages.findLast(
        (message) => message.getType() === "tool",
    );
    assert.match(toolMessage.content, /\[平台执行状态：executed\]/);
    assert.match(toolMessage.content, /填写和平台二次确认已完成/);
    assert.match(toolMessage.content, /"ok":true/);
});

test("a rejected MCP write does not return an executed form receipt", async () => {
    const f = fixture({ isError: true, content: [] });
    const input = await start(f);
    const filled = await f.service.resumeRun(input.runId, response(input), principal);
    await f.runner.wait(filled.id);
    const approval = f.store.listPendingInterrupts(f.session.id, principal)[0];
    const run = await f.service.resumeRun(
        approval.runId,
        {
            interruptId: approval.id,
            status: "resolved",
            payload: { approved: true },
            clientRequestId: "confirm-rejected-result",
        },
        principal,
    );
    await f.runner.wait(run.id);
    assert.equal(f.store.requireRun(run.id, principal).status, "failed");
    assert.equal(f.calls.length, 1);
    const checkpoint = await f.graph.getState({ configurable: { thread_id: f.session.threadId } });
    assert.equal(
        checkpoint.values.messages.some(
            (message) =>
                message.getType() === "tool" &&
                typeof message.content === "string" &&
                message.content.includes("[平台执行状态：executed]"),
        ),
        false,
    );
});

test("HTTP rejects wrong owners, forged surfaces, invalid fields and approval bypass without consuming the form", async () => {
    const f = fixture();
    const pending = await start(f);
    const path = `/runs/${pending.runId}/resume`;
    for (const token of ["b", "c"])
        assert.equal((await request(f, path, response(pending), token)).status, 404);
    const bypass = {
        interruptId: pending.id,
        status: "resolved",
        payload: { approved: true },
        clientRequestId: "bypass",
    };
    assert.equal((await request(f, path, bypass)).status, 400);
    const forged = response(pending);
    forged.payload.form.action.surfaceId = "other-surface";
    assert.equal((await request(f, path, forged)).status, 400);
    assert.equal(
        (await request(f, path, response(pending, { ...valid, extra: "injected" }))).status,
        400,
    );
    assert.equal((await request(f, path, response(pending, { label: "Example" }))).status, 400);
    assert.equal(f.store.listPendingInterrupts(f.session.id, principal).length, 1);
    assert.equal(f.calls.length, 0);
});

test("pending forms survive history retrieval and official AG-UI projection into the shared chat reducer", async () => {
    const f = fixture();
    const pending = await start(f);
    const history = await request(f, `/sessions/${f.session.id}/messages`);
    assert.equal(history.status, 200);
    assert.deepEqual((await history.json()).pendingInterrupts[0].form, pending.form);
    let projection = initialAgUiProjectionState;
    let state = chatReducer(initialChatState, {
        type: "submit",
        assistant: {
            id: "ai",
            role: "assistant",
            content: "",
            status: "loading",
            executionSteps: [],
            evidenceIds: [],
            views: [],
            approvals: [],
        },
        user: {
            id: "user",
            role: "user",
            content: "Create",
            status: "success",
            executionSteps: [],
            evidenceIds: [],
            views: [],
            approvals: [],
        },
    });
    for (const event of f.store.listEvents(pending.runId, principal)) {
        const result = projectAssistantEventToAgUi(event, projection);
        projection = result.state;
        for (const frame of result.events)
            state = chatReducer(state, { type: "event", event: frame });
    }
    assert.deepEqual(state.messages.at(-1).approvals[0].form, pending.form);
    assert.equal(
        state.messages.at(-1).executionSteps.find((step) => step.key === "run").title,
        "等待填写表单",
    );
});

test("cancelling a form or rejecting its final approval never invokes MCP", async () => {
    for (const afterForm of [false, true]) {
        const f = fixture();
        let pending = await start(f);
        if (afterForm) {
            const run = await f.service.resumeRun(pending.runId, response(pending), principal);
            await f.runner.wait(run.id);
            pending = f.store.listPendingInterrupts(f.session.id, principal)[0];
        }
        const run = await f.service.resumeRun(
            pending.runId,
            { interruptId: pending.id, status: "cancelled", clientRequestId: crypto.randomUUID() },
            principal,
        );
        await f.runner.wait(run.id);
        assert.equal(f.store.requireRun(run.id, principal).status, "cancelled");
        assert.equal(f.calls.length, 0);
    }
});

test("expired persisted form rejects submission and still permits cancellation", async () => {
    const f = fixture();
    const pending = await start(f);
    // Separate owned Run/interrupt simulates an expired durable checkpoint, without changing production time.
    const store = new InMemoryAgentStore();
    const session = store.createSession(principal, "assistant");
    store.saveSnapshot({
        id: f.snapshotId,
        version: 1,
        ownerId: principal.id,
        tenantId: principal.tenantId,
        mode: "assistant",
        capturedAt: new Date().toISOString(),
        context: { user: { id: principal.id }, permissions: { scopes: [] } },
    });
    const { run } = store.createRun({
        principal,
        sessionId: session.id,
        contextSnapshotId: f.snapshotId,
        message: "Create",
        clientRequestId: "start",
    });
    store.registerInterrupts(run.id, [{ ...pending, expiresAt: "2000-01-01T00:00:00.000Z" }]);
    store.finishRun(run.id, "interrupted", {});
    assert.throws(
        () =>
            store.createResumeRun({
                principal,
                interruptedRunId: run.id,
                response: response(pending),
            }),
        (error) => error.code === "INTERRUPT_EXPIRED",
    );
    assert.equal(
        store.createResumeRun({
            principal,
            interruptedRunId: run.id,
            response: { interruptId: pending.id, status: "cancelled", clientRequestId: "cancel" },
        }).created,
        true,
    );
});

test("unapproved or unsupported form behavior is not silently enabled", () => {
    const f = fixture();
    assert.throws(() =>
        createMcpLangChainTools({
            client: f.client,
            approvedTools: [f.tool],
            approveWrite: requireMcpToolConfirmation,
        }),
    );
    assert.throws(() =>
        createMcpLangChainTools({
            client: f.client,
            approvedTools: [{ ...f.tool, riskLevel: "read" }],
            collectForm: collectMcpToolForm,
        }),
    );
});

test("sequential interrupts with the same graph id retain separate UI state by Run", () => {
    /** 提供消息。 */
    const message = (id, runId, status) => ({
        id,
        role: "assistant",
        content: "",
        status: "success",
        executionSteps: [],
        evidenceIds: [],
        views: [],
        approvals: [{ id: "same-graph-id", runId, reason: "test", status }],
    });
    const state = {
        ...initialChatState,
        messages: [
            message("form", "run-form", "approved"),
            message("approval", "run-approval", "pending"),
        ],
    };
    const updated = chatReducer(state, {
        type: "approval-status",
        interruptId: "same-graph-id",
        interruptRunId: "run-approval",
        status: "submitting",
    });
    assert.equal(updated.messages[0].approvals[0].status, "approved");
    assert.equal(updated.messages[1].approvals[0].status, "submitting");
});
