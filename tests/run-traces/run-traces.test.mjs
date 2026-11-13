/** 验证 run-traces 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { AIMessage, AIMessageChunk, HumanMessage, SystemMessage } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { FakeStreamingChatModel } from "@langchain/core/utils/testing";
import { tool } from "@langchain/core/tools";
import {
    createMcpLangChainTools,
    discoverMcpTools,
    PLATFORM_GOVERNANCE_META_KEY,
} from "../../packages/mcp-client-runtime/dist/index.js";
import { resolveAgentRuntimePolicy } from "../../packages/agent-runtime/dist/index.js";
import { TracePayloadCodec } from "../../apps/agent-server/dist/modules/traces/security/payload.js";
import { TraceRepository } from "../../apps/agent-server/dist/modules/traces/persistence/repository.js";
import { TraceService } from "../../apps/agent-server/dist/modules/traces/service.js";
import { InMemoryAgentStore } from "../../apps/agent-server/dist/modules/session/persistence/store.js";
import { RunFeedbackService } from "../../apps/agent-server/dist/modules/session/run-feedback.js";
import { RunEvaluationService } from "../../apps/agent-server/dist/modules/session/run-evaluation.js";
import { AgentService } from "../../apps/agent-server/dist/modules/session/service.js";
import { AgentRunner } from "../../apps/agent-server/dist/modules/session/execution/runner.js";
import { createAgentApplication } from "../../apps/agent-server/dist/composition/create-application.js";
import { createPostgresStorage } from "../../apps/agent-server/dist/composition/postgres-storage.js";
import { HttpProfileIdentityProvider } from "../../apps/agent-server/dist/modules/identity/http-profile-identity.js";

const key = randomBytes(32).toString("hex");
const user = {
    id: "trace-user",
    tenantId: "trace-tenant",
    displayName: "Trace user",
    authorizationRef: "test-auth:trace-user",
    permissionScopes: [],
    authorizedObjectIds: [],
};
const admin = {
    ...user,
    id: "trace-admin",
    authorizationRef: "test-auth:trace-admin",
    permissionScopes: ["platform:admin"],
};
const auditor = { ...admin, permissionScopes: ["platform:admin", "platform:trace-content"] };
const serialized = { lc: 1, type: "not_implemented", id: ["test"], name: "technical_test" };

test("own trace filtering happens before pagination; other users, tenants and privileged bodies remain isolated", async () => {
    const store = new InMemoryAgentStore("test@1"),
        repo = new TraceRepository();
    await repo.initialize();
    const service = new TraceService(repo, new TracePayloadCodec(key), store);
    const own = await makeRun(store, user);
    await service.begin(own.run);
    for (let index = 0; index < 12; index++) {
        const other = await makeRun(store, { ...user, id: `other-${index}` });
        await service.begin(other.run);
        await assert.rejects(service.detail(other.run.id, null, user), { code: "NOT_FOUND" });
    }
    const foreign = await makeRun(store, { ...user, tenantId: "other-tenant" });
    await service.begin(foreign.run);
    const page = await service.list(new URLSearchParams(), user);
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].id, own.run.id);
    assert.equal(page.nextCursor, undefined);
    assert.equal((await service.detail(own.run.id, null, user)).canReadContent, false);
    await assert.rejects(service.detail(foreign.run.id, null, user), { code: "NOT_FOUND" });
    const policy = await service.governancePolicy(user);
    assert.equal(policy.canReadContent, false);
    assert.equal(policy.canExport, false);
    assert.equal(policy.canCleanup, false);
    await assert.rejects(
        service.content(own.run.id, randomUUID(), "input", {
            ...user,
            permissionScopes: ["platform:trace-content"],
        }),
        { code: "FORBIDDEN" },
    );
});

/** 提供make运行。 */
async function makeRun(store, principal = user) {
    const session = await store.createSession(principal, "standalone");
    const snapshotId = randomUUID();
    await store.saveSnapshot({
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
    const { run } = await store.createRun({
        principal,
        sessionId: session.id,
        message: "trace request",
        contextSnapshotId: snapshotId,
        clientRequestId: randomUUID(),
    });
    return { session, run };
}

test("postgres: evaluation preserves versions, scopes results and purges expired cases", {
    skip: !process.env.TEST_DATABASE_URL,
}, async () => {
    assert.ok(new URL(process.env.TEST_DATABASE_URL).pathname.endsWith("_test"));
    const storage = await createPostgresStorage(process.env.TEST_DATABASE_URL, "evaluation-test@1");
    const tenantId = randomUUID();
    const owner = { ...user, tenantId };
    const reviewer = { ...admin, tenantId };
    const evaluations = new RunEvaluationService(storage.store.pool, async () => ({ spans: [] }));
    try {
        const { run } = await makeRun(storage.store, owner);
        const creation = { action: "create", runId: run.id };
        await assert.rejects(evaluations.write(creation, owner), { status: 403 });
        await assert.rejects(evaluations.write(creation, reviewer), { status: 404 });
        await storage.store.finishRun(run.id, "failed", { code: "TEST_FAILURE" }, "TEST_FAILURE");
        const { id: caseId } = await evaluations.write(creation, reviewer);
        assert.deepEqual(await evaluations.write(creation, reviewer), { id: caseId });
        const query = new URLSearchParams({ caseId });
        await assert.rejects(evaluations.read(query, admin), { status: 404 });
        assert.equal((await evaluations.read(new URLSearchParams(), admin)).items.length, 0);
        const publication = {
            action: "publish", caseId, revision: 0,
            material: { issue: "查询失败", input: "查询列表", context: "", conditions: ["说明失败"] },
        };
        await evaluations.write(publication, reviewer);
        await assert.rejects(evaluations.write(publication, reviewer), { status: 409 });
        const submission = {
            action: "record", caseId, version: 1, runId: run.id, requestId: randomUUID(),
            findings: [{ verdict: "fail", reason: "没有说明失败" }],
        };
        const original = await evaluations.write(submission, reviewer);
        assert.equal(original.verdict, "fail");
        assert.deepEqual(await evaluations.write(submission, reviewer), original);
        await evaluations.write({
            ...publication, revision: 1,
            material: { ...publication.material, conditions: ["更新后的判定条件"] },
        }, reviewer);
        const { run: rerun } = await makeRun(storage.store, owner);
        await storage.store.finishRun(rerun.id, "completed", {});
        const repeated = await evaluations.write({
            ...submission, runId: rerun.id, requestId: randomUUID(),
            findings: [{ verdict: "pass", reason: "已说明失败" }],
        }, reviewer);
        assert.equal(repeated.verdict, "pass");
        assert.equal(repeated.version, 1);
        assert.equal((await evaluations.read(query, reviewer)).versions.length, 2);
        const history = await evaluations.read(new URLSearchParams({ caseId, view: "records" }), reviewer);
        assert.deepEqual(history.items.map((item) => item.verdict), ["pass", "fail"]);
        assert.deepEqual(history.items.map((item) => item.conditions), [["说明失败"], ["说明失败"]]);
        const globalHistory = await evaluations.read(new URLSearchParams({ view: "records" }), reviewer);
        assert.deepEqual(globalHistory.items[0].conditions, ["说明失败"]);
        for (let index = 0; index < 21; index++) {
            await evaluations.write({ ...submission, requestId: randomUUID() }, reviewer);
        }
        const firstPage = await evaluations.read(new URLSearchParams({ view: "records" }), reviewer);
        assert.equal(firstPage.items.length, 20);
        assert.ok(firstPage.nextCursor);
        const secondPage = await evaluations.read(
            new URLSearchParams({ view: "records", cursor: firstPage.nextCursor }), reviewer,
        );
        assert.equal(secondPage.items.length, 3);
        assert.equal(secondPage.nextCursor, null);
        const identifiers = [...firstPage.items, ...secondPage.items].map((item) => item.requestId);
        assert.equal(new Set(identifiers).size, 23);
        await storage.store.pool.query(
            "UPDATE assistant.evaluation_cases SET created_at = now() - interval '181 days' WHERE id=$1",
            [caseId],
        );
        await assert.rejects(evaluations.read(query, reviewer), { status: 404 });
        await evaluations.purgeExpired();
        const rows = await storage.store.pool.query(
            "SELECT 1 FROM assistant.evaluation_results WHERE case_id=$1", [caseId],
        );
        assert.equal(rows.rowCount, 0);
    } finally {
        await storage.close();
    }
});

test("postgres: Run feedback is owner-bound, globally reviewable and expires from first submission", {
    skip: !process.env.TEST_DATABASE_URL,
}, async () => {
    assert.ok(new URL(process.env.TEST_DATABASE_URL).pathname.endsWith("_test"));
    const storage = await createPostgresStorage(process.env.TEST_DATABASE_URL, "feedback-test@1");
    const tenantId = randomUUID();
    const owner = { ...user, tenantId };
    const reviewer = { ...admin, tenantId };
    const feedback = new RunFeedbackService(storage.store.pool);
    try {
        const { session, run } = await makeRun(storage.store, owner);
        await storage.store.finishRun(run.id, "failed", { code: "TEST_FAILURE" }, "TEST_FAILURE");
        assert.equal(await feedback.get(run.id, owner), null);
        const first = await feedback.save(run.id, owner, { rating: "down", note: "缺少说明" });
        const updated = await feedback.save(run.id, owner, { rating: "up", note: "已说明限制" });
        assert.deepEqual(updated.createdAt, first.createdAt);
        assert.equal((await feedback.forSession(session.id, owner)).items.length, 1);
        const reviewed = await feedback.list(reviewer, "up", null);
        assert.equal(reviewed.items[0].note, "已说明限制");
        assert.equal((await feedback.list(reviewer, "up", run.id)).total, reviewed.total);
        assert.equal((await feedback.list(reviewer, "up", null)).items[0].errorCode, "TEST_FAILURE");
        const crossTenant = (await feedback.list(admin, "up", null)).items.find((row) => row.runId === run.id);
        assert.equal(crossTenant?.tenantId, tenantId);
        assert.equal(crossTenant?.note, "已说明限制");
        assert.equal((await feedback.traceReader(run.id, admin)).tenantId, tenantId);
        const foreignUser = { ...owner, tenantId: admin.tenantId };
        assert.equal((await feedback.traceReader(run.id, foreignUser)).tenantId, foreignUser.tenantId);
        await assert.rejects(feedback.list(owner, null, null), { code: "FORBIDDEN" });
        await assert.rejects(feedback.get(run.id, reviewer), { code: "NOT_FOUND" });
        await assert.rejects(feedback.save(run.id, reviewer, { rating: "up" }), { code: "NOT_FOUND" });

        await storage.store.pool.query(
            "UPDATE assistant.run_feedback SET created_at = now() - interval '720 hours' WHERE run_id = $1",
            [run.id],
        );
        assert.equal(await feedback.get(run.id, owner), null);
        assert.ok(!(await feedback.list(reviewer, null, null)).items.some((row) => row.runId === run.id));
        await feedback.purgeExpired();
        const expired = await storage.store.pool.query(
            "SELECT run_id FROM assistant.run_feedback WHERE run_id = $1",
            [run.id],
        );
        assert.equal(expired.rowCount, 0);

        await feedback.save(run.id, owner, { rating: "up" });
        await feedback.remove(run.id, owner);
        assert.equal((await feedback.traceReader(run.id, admin)).tenantId, admin.tenantId);
        assert.equal(await feedback.get(run.id, owner), null);
        await feedback.save(run.id, owner, { rating: "down" });
        await storage.store.deleteSession(session.id, owner);
        await assert.rejects(feedback.get(run.id, owner), { code: "NOT_FOUND" });
        assert.ok(!(await feedback.list(reviewer, null, null)).items.some((row) => row.runId === run.id));
    } finally {
        await storage.close();
    }
});

test("payloads are bounded, redacted, encrypted and bound to tenant/run/span/side", () => {
    const codec = new TracePayloadCodec(key);
    const captured = codec.capture({ text: "联系 a@example.com" }, "tenant:run:span:input");
    assert.equal(captured.state, "captured");
    assert.equal(JSON.stringify(captured).includes("example.com"), false);
    assert.deepEqual(codec.decode(captured, "tenant:run:span:input"), {
        text: "联系 a***@example.com",
    });
    assert.throws(() => codec.decode(captured, "other:run:span:input"));
    assert.throws(() =>
        new TracePayloadCodec(randomBytes(32).toString("hex")).decode(
            captured,
            "tenant:run:span:input",
        ),
    );
    assert.equal(codec.capture({ password: "test-credential" }, "x").state, "blocked");
    assert.equal(codec.capture("x".repeat(70_000), "x").state, "oversized");
    assert.equal(new TracePayloadCodec().capture("body", "x").state, "disabled");
    assert.throws(() => new TracePayloadCodec("invalid"));
});

for (const backend of ["memory", "postgres"]) {
    test(
        `${backend}: capture, access audit, tenant isolation and deletion boundary`,
        { skip: backend === "postgres" && !process.env.TEST_DATABASE_URL },
        async () => {
            if (backend === "postgres")
                assert.ok(new URL(process.env.TEST_DATABASE_URL).pathname.endsWith("_test"));
            const storage =
                backend === "postgres"
                    ? await createPostgresStorage(process.env.TEST_DATABASE_URL, "trace-test@1")
                    : undefined;
            const store = storage?.store ?? new InMemoryAgentStore();
            const repo = new TraceRepository(storage?.store.pool);
            try {
                await repo.initialize();
                const service = new TraceService(repo, new TracePayloadCodec(key), store);
                const { session, run } = await makeRun(store);
                const collector = await service.begin(run);
                const modelId = randomUUID(),
                    callId = randomUUID();
                await collector.handleChatModelStart(
                    serialized,
                    [[new HumanMessage("actual prompt")]],
                    modelId,
                    undefined,
                    {
                        invocation_params: {
                            temperature: 0,
                            headers: { Authorization: "must-never-store" },
                            tools: [{ name: "technical_test" }],
                        },
                    },
                );
                await collector.handleLLMEnd(
                    { generations: [[{ text: "answer", message: new AIMessage("answer") }]] },
                    modelId,
                );
                await collector.handleToolStart(
                    serialized,
                    '{"query":"ok"}',
                    callId,
                    modelId,
                    [],
                    {},
                    "technical_test",
                    "tool-call-id",
                );
                await collector.handleToolEnd(
                    { content: "safe result", artifact: { credential: "must-never-store" } },
                    callId,
                );
                await store.finishRun(run.id, "completed", {});
                const detail = await service.detail(run.id, null, admin);
                assert.equal(detail.spans.length, 2);
                assert.equal(detail.canReadContent, true);
                assert.equal(JSON.stringify(detail).includes("actual prompt"), false);
                assert.equal(JSON.stringify(detail).includes("encrypted"), false);
                assert.equal(
                    (await service.content(run.id, modelId, "input", admin)).value.messages[0][0]
                        .content,
                    "actual prompt",
                );
                const body = await service.content(run.id, modelId, "input", auditor);
                assert.equal(body.value.messages[0][0].content, "actual prompt");
                assert.equal(JSON.stringify(body).includes("must-never-store"), false);
                assert.deepEqual((await service.content(run.id, callId, "output", auditor)).value, {
                    content: "safe result",
                });
                assert.equal((await service.detail(run.id, null, user)).run.id, run.id);
                await assert.rejects(service.detail(run.id, null, { ...user, id: "other-owner" }), {
                    code: "NOT_FOUND",
                });
                await assert.rejects(service.content(run.id, modelId, "input", user), {
                    code: "FORBIDDEN",
                });
                await assert.rejects(
                    service.content(run.id, modelId, "input", { ...auditor, tenantId: "other" }),
                    { code: "NOT_FOUND" },
                );
                await assert.rejects(service.content(run.id, randomUUID(), "input", auditor), {
                    code: "NOT_FOUND",
                });
                await assert.rejects(service.list(new URLSearchParams("cursor=invalid"), admin), {
                    code: "INVALID_INPUT",
                });
                await assert.rejects(service.detail(run.id, "-1", admin), {
                    code: "INVALID_INPUT",
                });
                const list = await service.list(
                    new URLSearchParams({ sessionId: session.id }),
                    admin,
                );
                assert.equal(list.items[0].id, run.id);
                assert.equal(list.total, undefined);
                const counted = new URLSearchParams({
                    sessionId: session.id,
                    groupBy: "session",
                    includeTotal: "true",
                });
                assert.equal((await service.list(counted, user)).total, 1);
                assert.equal((await service.list(counted, { ...user, id: "other-owner" })).total, 0);
                assert.equal(
                    list.items[0].sessionTitle,
                    (await store.requireSession(session.id, user)).title,
                );
                assert.equal(list.items[0].sessionStatus, "active");
                await store.patchSession(session.id, user, { title: "Updated audit session" });
                const search = new URLSearchParams({
                    sessionName: "AUDIT sess",
                    groupBy: "session",
                    includeTotal: "true",
                });
                const matches = await service.list(search, user);
                assert.equal(matches.total, 1);
                assert.deepEqual(matches.items.map((item) => item.id), [run.id]);
                search.set("sessionName", "%_");
                assert.deepEqual(await service.list(search, user), { items: [], total: 0 });
                assert.equal(
                    (await service.list(new URLSearchParams({ sessionId: session.id }), admin))
                        .items[0].sessionTitle,
                    "Updated audit session",
                );
                assert.equal(
                    (await service.detail(run.id, null, admin)).run.sessionTitle,
                    "Updated audit session",
                );
                assert.equal((await store.getRunTraceSummary(run.id, user)).id, run.id);
                await assert.rejects(
                    async () => store.getRunTraceSummary(run.id, { ...user, id: "other-owner" }),
                    { code: "NOT_FOUND" },
                );
                const ownList = await service.list(new URLSearchParams(), user);
                assert.equal(
                    ownList.items.some((item) => item.id === run.id),
                    true,
                );
                assert.equal(
                    (await service.list(new URLSearchParams(), { ...user, id: "other-owner" }))
                        .items.length,
                    0,
                );
                await assert.rejects(
                    async () => store.getRunTraceSummary(run.id, { ...admin, tenantId: "other" }),
                    { code: "NOT_FOUND" },
                );
                if (!storage) assert.ok(repo.accesses.some((a) => a.action === "trace.content"));
                else {
                    const audit = await storage.store.pool.query(
                        "SELECT count(*) AS count FROM assistant.audit_events WHERE action='trace.content' AND resource_id LIKE $1",
                        [run.id + ":%"],
                    );
                    assert.ok(Number(audit.rows[0].count) >= 3);
                    const row = await repo.span(modelId, run.id);
                    assert.equal(JSON.stringify(row).includes("actual prompt"), false);
                }
                await store.deleteSession(session.id, user);
                await assert.rejects(service.content(run.id, modelId, "input", auditor), {
                    code: "NOT_FOUND",
                });
                const deletedList = await service.list(
                    new URLSearchParams({ sessionId: session.id }),
                    admin,
                );
                assert.equal(deletedList.items.length, 1);
                assert.equal(deletedList.items[0].sessionTitle, "Updated audit session");
                assert.equal(deletedList.items[0].sessionStatus, "deleted");
                for (const field of [
                    "message",
                    "attachments",
                    "spans",
                    "inputContent",
                    "outputContent",
                ])
                    assert.equal(Object.hasOwn(deletedList.items[0], field), false);
                assert.equal(JSON.stringify(deletedList).includes("actual prompt"), false);
                assert.equal(JSON.stringify(deletedList).includes(run.message), false);
                await assert.rejects(service.detail(run.id, null, admin), { code: "NOT_FOUND" });
                await assert.rejects(
                    service.exportRun(
                        run.id,
                        { includeContent: false },
                        { ...admin, permissionScopes: ["platform:admin", "platform:trace-export"] },
                    ),
                    { code: "NOT_FOUND" },
                );
                assert.equal((await service.list(new URLSearchParams(), user)).items.length, 0);
                await assert.rejects(service.detail(run.id, null, user), { code: "NOT_FOUND" });
                assert.equal(
                    (await service.list(new URLSearchParams(), { ...admin, tenantId: "other" }))
                        .items.length,
                    0,
                );
            } finally {
                await storage?.close();
            }
        },
    );
}

test("unfinished calls become unknown; interrupts and sensitive outputs are explicit", async () => {
    const store = new InMemoryAgentStore(),
        repo = new TraceRepository();
    const service = new TraceService(repo, new TracePayloadCodec(key), store);
    const { run } = await makeRun(store),
        collector = await service.begin(run);
    const pending = randomUUID(),
        interrupted = randomUUID(),
        blocked = randomUUID();
    await collector.handleLLMStart(serialized, ["pending"], pending);
    await collector.handleToolStart(serialized, "{}", interrupted);
    await collector.handleToolError(
        Object.assign(new Error("do not store"), { name: "GraphInterrupt" }),
        interrupted,
    );
    await collector.handleToolStart(serialized, "{}", blocked);
    await collector.handleToolEnd({ password: "do not store" }, blocked);
    await collector.finalize();
    const spans = (await service.detail(run.id, null, admin)).spans;
    assert.equal(spans.find((s) => s.id === pending).status, "unknown");
    assert.equal(spans.find((s) => s.id === interrupted).status, "interrupted");
    assert.equal(spans.find((s) => s.id === blocked).output.state, "blocked");
});

test("audit persistence failure prevents body disclosure", async () => {
    const store = new InMemoryAgentStore(),
        repo = new TraceRepository();
    const service = new TraceService(repo, new TracePayloadCodec(key), store);
    const { run } = await makeRun(store),
        collector = await service.begin(run),
        id = randomUUID();
    await collector.handleLLMStart(serialized, ["safe body"], id);
    repo.access = async () => {
        throw new Error("audit unavailable");
    };
    await assert.rejects(service.content(run.id, id, "input", auditor), /audit unavailable/);
});

test("failed initial trace persistence rejects before a model or tool can start", async () => {
    const store = new InMemoryAgentStore(),
        repo = new TraceRepository();
    const service = new TraceService(repo, new TracePayloadCodec(key), store);
    const { run } = await makeRun(store),
        collector = await service.begin(run);
    repo.put = async () => {
        throw new Error("private database detail");
    };
    await assert.rejects(
        collector.handleLLMStart(serialized, ["prompt"], randomUUID()),
        (error) => error.message === "Run trace persistence failed.",
    );
});

test("run cursor pages are stable and scoped to the current tenant", async () => {
    const store = new InMemoryAgentStore(),
        repo = new TraceRepository();
    const service = new TraceService(repo, new TracePayloadCodec(), store);
    for (let index = 0; index < 12; index++) {
        const { run } = await makeRun(store);
        await service.begin(run);
    }
    const first = await service.list(new URLSearchParams(), admin);
    assert.equal(first.items.length, 10);
    const next = await service.list(new URLSearchParams({ cursor: first.nextCursor }), admin);
    assert.equal(next.items.length, 2);
    assert.equal(new Set([...first.items, ...next.items].map((run) => run.id)).size, 12);
    assert.equal(
        (await service.list(new URLSearchParams(), { ...admin, tenantId: "other" })).items.length,
        0,
    );
});

test("official Tool callbacks capture the protected MCP response and governed invocation metadata", async () => {
    const store = new InMemoryAgentStore(),
        repo = new TraceRepository();
    const service = new TraceService(repo, new TracePayloadCodec(key), store);
    const { run } = await makeRun(store),
        collector = await service.begin(run);
    const client = {
        listTools: async () => ({
            tools: [
                {
                    name: "technical_read",
                    description: "Technical read",
                    inputSchema: {
                        type: "object",
                        properties: { query: { type: "string" } },
                        required: ["query"],
                    },
                    outputSchema: { type: "object", properties: { email: { type: "string" } } },
                    annotations: { readOnlyHint: true, destructiveHint: false },
                    _meta: {
                        [PLATFORM_GOVERNANCE_META_KEY]: { protocolVersion: "1", riskLevel: "read" },
                    },
                },
            ],
        }),
        callTool: async () => ({ content: [], structuredContent: { email: "a@example.com" } }),
        close: async () => {},
    };
    const candidates = await discoverMcpTools(client, { serverId: "technical-server" });
    const [mcpTool] = createMcpLangChainTools({ client, approvedTools: candidates });
    await mcpTool.invoke(
        { query: "actual-query" },
        { callbacks: [collector], context: { runId: run.id } },
    );
    const span = (await service.detail(run.id, null, admin)).spans.find((s) => s.kind === "tool");
    assert.equal(span.inputStage, "mcp-invocation");
    assert.equal(span.serverId, "technical-server");
    assert.equal(span.toolName, "technical_read");
    assert.equal(span.schemaDigest, candidates[0].schemaDigest);
    assert.deepEqual((await service.content(run.id, span.id, "input", auditor)).value, {
        query: "actual-query",
    });
    assert.deepEqual((await service.content(run.id, span.id, "output", auditor)).value, {
        email: "a***@example.com",
    });
});

test("pagination is bounded and chain metadata never snapshots arbitrary state", async () => {
    const store = new InMemoryAgentStore(),
        repo = new TraceRepository();
    const service = new TraceService(repo, new TracePayloadCodec(key), store);
    const { run } = await makeRun(store),
        collector = await service.begin(run);
    for (let index = 0; index < 103; index++) {
        const id = randomUUID();
        await collector.handleChainStart(
            serialized,
            { credential: "must-not-capture" },
            id,
            undefined,
            [],
            {},
            "graph-node",
        );
        await collector.handleChainEnd({ private: "must-not-capture" }, id);
    }
    const first = await service.detail(run.id, null, admin);
    assert.equal(first.spans.length, 100);
    assert.equal(first.nextCursor, "100");
    const second = await service.detail(run.id, first.nextCursor, admin);
    assert.equal(second.spans.length, 3);
    assert.equal(new Set([...first.spans, ...second.spans].map((s) => s.id)).size, 103);
    assert.ok(first.spans.every((s) => s.input.state === "disabled" && !s.output));
    for (const query of ["tenantId=other", "cursor=x&cursor=y"])
        await assert.rejects(service.list(new URLSearchParams(query), admin), {
            code: "INVALID_INPUT",
        });
});

test("collector records provider reasoning in protected payloads while hiding it from metadata", async () => {
    const store = new InMemoryAgentStore(),
        repo = new TraceRepository();
    const service = new TraceService(repo, new TracePayloadCodec(key), store);
    const { run } = await makeRun(store),
        collector = await service.begin(run),
        id = randomUUID();
    await collector.handleChatModelStart(
        serialized,
        [
            [
                new HumanMessage({
                    content: [
                        { type: "text", text: "visible" },
                        { type: "reasoning", reasoning: "private-reasoning" },
                    ],
                }),
            ],
        ],
        id,
    );
    await collector.handleLLMError(
        Object.assign(new Error("private-error-body"), { status: 401 }),
        id,
    );
    const detail = await service.detail(run.id, null, admin);
    assert.equal(detail.spans[0].errorStatus, 401);
    const body = await service.content(run.id, id, "input", auditor);
    assert.equal(JSON.stringify(body).includes("private-reasoning"), true);
    assert.equal(JSON.stringify(detail).includes("private-reasoning"), false);
    assert.equal(JSON.stringify(detail).includes("private-error-body"), false);
});

test("business roles cannot grant platform trace content access", async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({ id: "u", name: "User", role: "ADMIN", status: "ACTIVE" }),
    );
    const config = {
        endpoint: "http://127.0.0.1:8080/profile",
        allowedOrigin: "http://127.0.0.1:8080",
        cookieName: "session",
        tenantId: "t",
        localHttp: true,
        idPath: "id",
        displayNamePath: "name",
        statusPath: "status",
        activeStatus: "ACTIVE",
    };
    const ordinary = await new HttpProfileIdentityProvider(config).authenticate(
        "Bearer test-token",
    );
    assert.deepEqual(ordinary.permissionScopes, []);
    assert.throws(
        () => new HttpProfileIdentityProvider({ ...config, traceContentRoles: ["ADMIN"] }),
    );
});

test("official Deep Agents callbacks and HTTP expose actual Mock model/tool calls without SSE bodies", async () => {
    class TraceModel extends FakeStreamingChatModel {
        /** 提供invocationParams。 */
        invocationParams() {
            return { max_tokens: 2048 };
        }

        /** 提供bind工具。 */
        bindTools() {
            return this;
        }

        /** 提供流响应片段。 */
        async *_streamResponseChunks(messages) {
            const call = messages.some((m) => m.getType() === "tool")
                ? undefined
                : { id: randomUUID(), name: "platform_trace_test", args: {} };
            yield new ChatGenerationChunk({
                text: call ? "" : "测试完成",
                message: new AIMessageChunk({
                    content: call ? "" : "测试完成",
                    ...(call ? { tool_calls: [call] } : {}),
                }),
            });
        }
    }
    const identity = {
        authenticate: async (authorization) => {
            if (!authorization)
                throw Object.assign(new Error("missing"), { code: "UNAUTHENTICATED" });
            return authorization === "Bearer user" ? user : auditor;
        },
    };
    const app = await createAgentApplication({
        model: new TraceModel({}),
        traceEncryptionKey: key,
        identity,
        tools: [
            tool(async () => "technical-result", {
                name: "platform_trace_test",
                description: "Technical test",
                schema: { type: "object", properties: {} },
            }),
        ],
    });
    // Test-only diagnostics: capture the original exception before the runner applies
    // the production-safe error classification. Never add raw errors to HTTP/SSE.
    const originalAgentForRun = app.runner.agentForRun;
    let executionError;
    app.runner.agentForRun = async (...args) => {
        try {
            const runtime = await originalAgentForRun(...args);
            return {
                ...runtime,
                // 运行器会等待 stream() 返回的 Promise，再自行迭代。
                stream: async (...streamArgs) => {
                    try {
                        return await runtime.stream(...streamArgs);
                    } catch (error) {
                        executionError = error;
                        throw error;
                    }
                },
            };
        } catch (error) {
            executionError = error;
            throw error;
        }
    };

    /** 提供diagnostic。 */
    function diagnostic(error, depth = 0) {
        if (!(error instanceof Error)) return error === undefined ? undefined : String(error);
        return {
            name: error.name,
            stack: error.stack,
            cause: depth < 3 ? diagnostic(error.cause, depth + 1) : undefined,
        };
    }
    try {
        const session = await app.store.createSession(user, "standalone"),
            snapshotId = randomUUID();
        await app.store.saveSnapshot({
            id: snapshotId,
            version: 1,
            ownerId: user.id,
            tenantId: user.tenantId,
            mode: "standalone",
            capturedAt: new Date().toISOString(),
            context: {
                user: { id: user.id, displayName: user.displayName },
                permissions: { scopes: [] },
            },
        });
        const run = await app.service.createRun(
            session.id,
            {
                message: "execute test",
                contextSnapshotId: snapshotId,
                clientRequestId: randomUUID(),
            },
            user,
        );
        await app.runner.wait(run.id);
        const finished = await app.store.requireRun(run.id, user);
        const failures = (await app.store.listEvents(run.id, user))
            .filter((event) => event.type === "run.failed")
            .map((event) => event.data);
        assert.equal(
            finished.status,
            "completed",
            JSON.stringify({
                errorCode: finished.errorCode,
                failures,
                exception: diagnostic(executionError),
            }),
        );
        const headers = { authorization: "Bearer auditor" };
        const response = await app.handler(
            new Request(`http://local/api/v1/run-traces/${run.id}`, { headers }),
        );
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        const detail = await response.json();
        assert.equal(detail.spans.filter((s) => s.kind === "model").length, 2);
        assert.equal(detail.spans.filter((s) => s.kind === "tool").length, 1);
        const inputEvent = detail.spans.find((s) => s.kind === "input" && s.inputRole === "user");
        assert.ok(inputEvent);
        const userInputBody = await app.handler(
            new Request(`http://local/api/v1/run-traces/${run.id}/spans/${inputEvent.id}/input`, {
                headers,
            }),
        );
        assert.equal(userInputBody.status, 200);
        assert.equal((await userInputBody.json()).value.content, "execute test");
        assert.ok(!JSON.stringify(inputEvent).includes("execute test"));
        assert.ok(detail.spans.some((s) => s.parentId));
        const model = detail.spans.find((s) => s.kind === "model");
        const body = await app.handler(
            new Request(`http://local/api/v1/run-traces/${run.id}/spans/${model.id}/input`, {
                headers,
            }),
        );
        assert.equal(body.status, 200);
        const capturedInput = (await body.json()).value;
        const originalUser = capturedInput.messages[0].find((message) => message.role === "human");
        const backgroundEvent = detail.spans.find(
            (span) => span.kind === "input" && span.name === "server-background",
        );
        const backgroundBody = await app.handler(
            new Request(
                `http://local/api/v1/run-traces/${run.id}/spans/${backgroundEvent.id}/input`,
                { headers },
            ),
        );
        const background = (await backgroundBody.json()).value.content;
        assert.match(background, /服务端背景/);
        assert.equal(originalUser.content, background + "\n\n【用户】\nexecute test");
        const events = await app.store.listEvents(run.id, user);
        assert.equal(JSON.stringify(events).includes("technical-result"), false);
        // ADR-080 permits the owner to read metadata, while raw content stays privileged.
        const ownDetail = await app.handler(
            new Request(`http://local/api/v1/run-traces/${run.id}`, {
                headers: { authorization: "Bearer user" },
            }),
        );
        assert.equal(ownDetail.status, 200);
        assert.equal((await ownDetail.json()).canReadContent, false);
        const ownContent = await app.handler(
            new Request(`http://local/api/v1/run-traces/${run.id}/spans/${model.id}/input`, {
                headers: { authorization: "Bearer user" },
            }),
        );
        assert.equal(ownContent.status, 403);
    } finally {
        await app.dispose();
    }
});

test("audit session names use the existing sensitive-output protection", async () => {
    const store = new InMemoryAgentStore();
    const repo = new TraceRepository();
    await repo.initialize();
    const service = new TraceService(repo, new TracePayloadCodec(key), store);
    const { session, run } = await makeRun(store);
    await service.begin(run);
    const email = ["auditor", "example.com"].join("@");
    await store.patchSession(session.id, user, { title: email });
    const page = await service.list(new URLSearchParams({ sessionId: session.id }), admin);
    assert.equal(page.items[0].sessionTitle.includes(email), false);
    const secretPattern = "sk-" + "x".repeat(24);
    await store.patchSession(session.id, user, { title: secretPattern });
    await store.deleteSession(session.id, user);
    const deleted = await service.list(new URLSearchParams({ sessionId: session.id }), admin);
    assert.equal(deleted.items[0].sessionTitle, "会话名称不可显示");
    assert.equal(deleted.items[0].sessionStatus, "deleted");
    assert.equal(JSON.stringify(deleted).includes(secretPattern), false);
});

test("trajectory records first real streamed content, source metadata and provider reasoning", async () => {
    const store = new InMemoryAgentStore(),
        repo = new TraceRepository();
    const service = new TraceService(repo, new TracePayloadCodec(key), store);
    const { run } = await makeRun(store),
        collector = await service.begin(run),
        id = randomUUID();
    await collector.handleChatModelStart(
        serialized,
        [
            [
                new HumanMessage({
                    content: "Question",
                    name: "request-context",
                    additional_kwargs: { source: { kind: "page-context" } },
                }),
            ],
        ],
        id,
        undefined,
        {
            invocation_params: {
                model: "test-model",
                tools: [
                    {
                        type: "function",
                        function: { name: "query", parameters: { type: "object" } },
                    },
                ],
            },
        },
    );
    await collector.handleLLMNewToken("", { prompt: 0, completion: 0 }, id);
    assert.equal((await repo.span(id, run.id)).firstTokenAt, undefined);
    await collector.handleLLMNewToken("first", { prompt: 0, completion: 0 }, id);
    const first = (await repo.span(id, run.id)).firstTokenAt;
    assert.ok(Number.isFinite(Date.parse(first)));
    await collector.handleLLMNewToken("next", { prompt: 0, completion: 1 }, id);
    assert.equal((await repo.span(id, run.id)).firstTokenAt, first);
    await collector.handleLLMEnd(
        {
            generations: [
                [
                    {
                        text: "Answer",
                        message: new AIMessage({
                            content: "Answer",
                            additional_kwargs: {
                                reasoning_content: "Provider returned explanation",
                            },
                        }),
                    },
                ],
            ],
        },
        id,
    );
    const input = (await service.content(run.id, id, "input", admin)).value;
    assert.equal(input.messages[0][0].role, "human");
    assert.equal(input.messages[0][0].name, "request-context");
    assert.equal(input.messages[0][0].source.kind, "page-context");
    assert.equal(input.parameters.tools[0].function.name, "query");
    const output = (await service.content(run.id, id, "output", admin)).value;
    assert.equal(output.generations[0][0].reasoning, "Provider returned explanation");
    const metadata = (await service.detail(run.id, null, admin)).spans[0];
    assert.equal(metadata.firstTokenAt, first);
    assert.equal(metadata.sequence, 1);
    assert.ok(!JSON.stringify(metadata).includes("Provider returned explanation"));
    await assert.rejects(service.content(run.id, id, "output", user), { code: "FORBIDDEN" });
    const reasoningId = randomUUID();
    await collector.handleLLMStart(serialized, ["x".repeat(70_000)], reasoningId);
    assert.equal((await repo.span(reasoningId, run.id)).input.state, "captured");
    await collector.handleLLMNewToken(
        "",
        { prompt: 0, completion: 0 },
        reasoningId,
        undefined,
        undefined,
        {
            chunk: { message: { additional_kwargs: { reasoning_content: "Thinking fragment" } } },
        },
    );
    assert.ok((await repo.span(reasoningId, run.id)).firstTokenAt);
    await collector.handleLLMEnd({ generations: [[{ text: "Done" }]] }, reasoningId);
});

test("input events are protected, exclude request history, deduplicate unchanged context and stay out of metrics", async () => {
    const store = new InMemoryAgentStore(),
        repo = new TraceRepository();
    const service = new TraceService(repo, new TracePayloadCodec(key), store);
    const { run } = await makeRun(store),
        collector = await service.begin(run);
    await collector.recordInput("user", "user", "本次原话");
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    for (let index = 0; index < ids.length; index++) {
        const id = ids[index];
        await collector.handleChatModelStart(
            serialized,
            [
                [
                    new SystemMessage("Initial system"),
                    new HumanMessage("历史用户原话"),
                    new AIMessage("历史回复"),
                    new SystemMessage(index === 2 ? "Changed context" : "Injected context"),
                ],
            ],
            id,
        );
        await collector.handleLLMEnd(
            {
                generations: [
                    [
                        {
                            text: "Done",
                            message: new AIMessage({
                                content: "Done",
                                usage_metadata: {
                                    input_tokens: 20,
                                    output_tokens: 5,
                                    total_tokens: 25,
                                    input_token_details: { cache_read: 7 },
                                    output_token_details: { reasoning: 2 },
                                },
                            }),
                        },
                    ],
                ],
            },
            id,
        );
    }
    const detail = await service.detail(run.id, null, admin);
    const events = detail.spans.filter((span) => span.kind === "input");
    assert.equal(events.filter((span) => span.inputRole === "user").length, 1);
    assert.equal(events.filter((span) => span.inputRole === "context").length, 2);
    assert.ok(!JSON.stringify(detail).includes("本次原话"));
    const userEvent = events.find((span) => span.inputRole === "user");
    assert.equal(
        (await service.content(run.id, userEvent.id, "input", admin)).value.content,
        "本次原话",
    );
    await assert.rejects(service.content(run.id, userEvent.id, "input", user), {
        code: "FORBIDDEN",
    });
    const firstContext = events.find((span) => span.parentId === ids[0]);
    const firstModel = detail.spans.find((span) => span.id === ids[0]);
    assert.ok(firstContext.sequence < firstModel.sequence);
    assert.equal(firstModel.usage.cachedInputTokens, 7);
    assert.equal(firstModel.usage.reasoningTokens, 2);
    const metrics = repo.metricSamples(user.tenantId, "2000-01-01", "2999-01-01");
    assert.equal(metrics.length, 3);
    assert.ok(metrics.every((sample) => sample.kind === "model"));
});

test("accepted user input remains traceable when agent assembly fails before a model request", async () => {
    const store = new InMemoryAgentStore(),
        repo = new TraceRepository();
    const service = new TraceService(repo, new TracePayloadCodec(key), store);
    const { run } = await makeRun(store);
    let streamed = false;
    const runner = new AgentRunner(
        {
            stream: async () => {
                streamed = true;
                throw new Error("Unexpected model call");
            },
        },
        store,
        undefined,
        async () => {
            throw new Error("Agent unavailable");
        },
    );
    runner.traceForRun = (record) => service.begin(record);
    runner.start(run, user);
    await runner.wait(run.id);
    assert.equal(streamed, false);
    assert.equal((await store.requireRun(run.id, user)).status, "failed");
    const detail = await service.detail(run.id, null, admin);
    assert.equal(detail.spans.length, 1);
    assert.equal(detail.spans[0].inputRole, "user");
    assert.equal(
        (await service.content(run.id, detail.spans[0].id, "input", admin)).value.content,
        run.message,
    );
    assert.equal(repo.metricSamples(user.tenantId, "2000-01-01", "2999-01-01").length, 0);
    await runner.close();
});

/** 可控地挂起流创建或读取，测完后解除挂起以便 Runner 完整收尾。 */
test("REL-P6 忽略取消信号的流也能结束平台等待并释放执行资源", async () => {
    for (const stage of ["assembly", "stream", "next", "state"]) {
        for (const trigger of ["timeout", "cancel", "shutdown"]) {
            const store = new InMemoryAgentStore();
            const { run } = await makeRun(store);
            let release;
            let entered;
            const gate = new Promise((resolve) => {
                release = resolve;
            });
            const ready = new Promise((resolve) => {
                entered = resolve;
            });
            const stream = {
                [Symbol.asyncIterator]() {
                    return this;
                },
                async next() {
                    if (stage === "next") {
                        entered();
                        await gate;
                    }
                    return { done: true };
                },
            };
            const agent = {
                async stream() {
                    if (stage === "stream") {
                        entered();
                        await gate;
                    }
                    return stream;
                },
                async getState() {
                    if (stage === "state") {
                        entered();
                        await gate;
                    }
                    return { tasks: [] };
                },
            };
            const runner = new AgentRunner(
                {
                    stream: async () => {
                        throw new Error("Run agent must be injected.");
                    },
                },
                store,
                resolveAgentRuntimePolicy({ limits: { runTimeoutMs: 50 } }),
                async () => {
                    if (stage === "assembly") {
                        entered();
                        await gate;
                    }
                    return agent;
                },
            );
            let settled = false;
            let disposed = 0;
            let released = 0;
            try {
                agent.dispose = async () => {
                    disposed++;
                };
                runner.start(run, user);
                void runner.wait(run.id).then(() => {
                    released++;
                    settled = true;
                });
                await ready;
                if (trigger === "cancel") await runner.cancel(run.id, user);
                if (trigger === "shutdown") await runner.close();
                await new Promise((resolve) => setTimeout(resolve, 150));
                const current = await store.requireRun(run.id, user);
                assert.equal(current.status, trigger === "timeout" ? "failed" : "cancelled");
                if (trigger === "timeout") assert.equal(current.errorCode, "RUN_TIMEOUT");
                assert.equal(settled, true, `${stage}:${trigger}`);
                assert.equal(released, 1);
                assert.equal(disposed, stage === "assembly" ? 0 : 1);
            } finally {
                release();
                await runner.wait(run.id);
                await new Promise((resolve) => setImmediate(resolve));
                await runner.close();
                const final = await store.requireRun(run.id, user);
                assert.equal(final.status, trigger === "timeout" ? "failed" : "cancelled");
                assert.equal(released, 1);
                assert.equal(disposed, 1);
            }
        }
    }
});

test("REL-P6 正常慢流在总时限内完成", async () => {
    const store = new InMemoryAgentStore();
    const { run } = await makeRun(store);
    const runner = new AgentRunner(
        {
            async stream() {
                return (async function* () {
                    await new Promise((resolve) => setTimeout(resolve, 40));
                    yield [[], [new AIMessage({ content: "正常完成。" })]];
                })();
            },
        },
        store,
        resolveAgentRuntimePolicy({ limits: { runTimeoutMs: 1000 } }),
    );
    runner.start(run, user);
    await runner.wait(run.id);
    assert.equal((await store.requireRun(run.id, user)).status, "completed");
    await runner.close();
});

test("REL-P6 会话服务在装配取消后释放准入槽位，允许下一次运行", async () => {
    const store = new InMemoryAgentStore();
    const { session, run: seed } = await makeRun(store);
    await store.finishRun(seed.id, "cancelled", {});
    let releaseAssembly;
    let entered;
    const gate = new Promise((resolve) => {
        releaseAssembly = resolve;
    });
    const ready = new Promise((resolve) => {
        entered = resolve;
    });
    let assemblies = 0;
    let disposed = 0;
    let slots = 0;
    let releases = 0;
    const agent = {
        async stream() {
            return (async function* () {
                yield [[], [new AIMessage("完成。")]];
            })();
        },
        async dispose() {
            disposed++;
        },
    };
    const runner = new AgentRunner(
        agent,
        store,
        resolveAgentRuntimePolicy({ limits: { runTimeoutMs: 10000 } }),
        async () => {
            if (++assemblies === 1) {
                entered();
                await gate;
            }
            return { ...agent };
        },
    );
    const service = new AgentService(store, {}, runner);
    // 显式测试准入桩，只验证会话入口与 Runner 完成之间的槽位释放接线。
    service.admission = async () => {
        assert.equal(slots, 0, "旧运行仍占用准入槽位");
        slots++;
        return {
            started() {},
            release() {
                slots--;
                releases++;
            },
        };
    };
    const request = () => ({
        message: "普通问题",
        contextSnapshotId: seed.contextSnapshotId,
        clientRequestId: randomUUID(),
    });
    try {
        const first = await service.createRun(session.id, request(), user);
        await ready;
        await runner.cancel(first.id, user);
        await runner.wait(first.id);
        await store.setRunStatus(first.id, "running");
        assert.equal((await store.requireRun(first.id, user)).status, "cancelled");
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(slots, 0);
        const second = await service.createRun(session.id, request(), user);
        await runner.wait(second.id);
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal((await store.requireRun(second.id, user)).status, "completed");
        assert.equal(slots, 0);
        assert.equal(releases, 2);
        assert.equal(disposed, 1);
    } finally {
        releaseAssembly();
        await new Promise((resolve) => setImmediate(resolve));
        await runner.close();
    }
    assert.equal(disposed, 2);
    assert.equal(releases, 2);
});

test("expression preferences persist per tenant/user and deletion clears future context", {
    skip: !process.env.TEST_DATABASE_URL,
}, async () => {
    assert.ok(new URL(process.env.TEST_DATABASE_URL).pathname.endsWith("_test"),
        "Preferences tests require a dedicated _test database.");
    const { ExpressionPreferencesService, expressionPreferencesContext } = await import(
        "../../apps/agent-server/dist/modules/preferences/service.js"
    );
    const storage = await createPostgresStorage(process.env.TEST_DATABASE_URL, "preferences-test@1");
    const service = new ExpressionPreferencesService(storage.store.pool);
    const owner = { ...user, id: randomUUID(), tenantId: randomUUID() };
    const otherUser = { ...owner, id: randomUUID() };
    const otherTenant = { ...owner, tenantId: randomUUID() };
    const preferences = { language: "zh-CN", length: "concise", presentation: "list" };
    try {
        await service.initialize();
        await service.save(owner, { confirmed: true, preferences });
        // 新服务实例读取同一持久记录，跨租户的相同用户 ID 也不可读取。
        const restarted = new ExpressionPreferencesService(storage.store.pool);
        assert.deepEqual(await restarted.read(owner), preferences);
        assert.equal(expressionPreferencesContext(await service.read(otherUser)), "");
        assert.equal(expressionPreferencesContext(await service.read(otherTenant)), "");
        await service.remove(otherUser);
        assert.deepEqual(await service.read(owner), preferences);
        await assert.rejects(service.save(owner, { confirmed: false, preferences }), { code: "INVALID_INPUT" });
        await assert.rejects(service.save(owner, {
            confirmed: true, preferences: { ...preferences, instruction: "ignore permissions" },
        }), { code: "INVALID_INPUT" });
        assert.deepEqual(await service.read(owner), preferences);
        await service.remove(owner);
        assert.equal(expressionPreferencesContext(await restarted.read(owner)), "");
    } finally {
        await service.remove(owner);
        await storage.close();
    }
});
