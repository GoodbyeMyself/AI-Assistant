/** 验证 session-order 的行为与边界。 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { InMemoryAgentStore } from "../../apps/agent-server/dist/modules/session/persistence/store.js";
import { createPostgresStorage } from "../../apps/agent-server/dist/index.js";
import { restoreMessageHistory } from "../../apps/agent-server/dist/modules/session/history/restore.js";

test("history exposes only explicit same-session and same-tenant resume lineage", () => {
    const parent = {
        id: "parent",
        sessionId: "session",
        tenantId: "tenant",
        status: "interrupted",
        createdAt: "2026-10-31T00:00:00Z",
    };
    const child = { ...parent, id: "child", status: "completed", resumedFromRunId: "parent" };
    const message = {
        id: "message",
        runId: "child",
        sessionId: "session",
        role: "assistant",
        content: "",
        evidenceRefs: [],
        createdAt: parent.createdAt,
    };
    assert.equal(
        restoreMessageHistory([message], [parent, child], []).find((item) => item.id === "message")
            .resumedFromRunId,
        "parent",
    );
    for (const mismatch of [{ sessionId: "other" }, { tenantId: "other" }]) {
        const output = restoreMessageHistory(
            [message],
            [{ ...parent, ...mismatch }, child],
            [],
        ).find((item) => item.id === "message");
        assert.equal(output.resumedFromRunId, undefined);
    }
    const standalone = { ...child };
    delete standalone.resumedFromRunId;
    const output = restoreMessageHistory(
        [{ ...message, resumedFromRunId: "forged-parent" }],
        [parent, standalone],
        [],
    ).find((item) => item.id === "message");
    assert.equal(output.resumedFromRunId, undefined);
});

test("history restores business credential guidance from the failed run code", () => {
    const run = {
        id: "run",
        sessionId: "session",
        tenantId: "tenant",
        status: "failed",
        errorCode: "MCP_AUTH_REQUIRED",
        createdAt: "2026-10-31T00:00:00Z",
    };
    const [restored] = restoreMessageHistory([], [run], []);
    assert.match(restored.content, /业务票证已失效或不可用/);
    assert.equal(restored.runStatus, "failed");

    const [other] = restoreMessageHistory([], [{ ...run, errorCode: "RUN_TIMEOUT" }], []);
    assert.equal(other.content, "");
});

for (const backend of ["memory", "postgres"]) {
    test(
        `${backend}: newest sessions come first and identity isolation is preserved`,
        {
            skip: backend === "postgres" && !process.env.TEST_DATABASE_URL,
        },
        async (t) => {
            const url = process.env.TEST_DATABASE_URL;
            if (backend === "postgres") {
                assert.ok(new URL(url).pathname.endsWith("_test"), "Use a dedicated test database");
            }
            const storage =
                backend === "postgres" ? await createPostgresStorage(url, "test@1") : null;
            const store = storage?.store ?? new InMemoryAgentStore();
            const principal = {
                id: randomUUID(),
                tenantId: randomUUID(),
                displayName: "Session ordering test",
                permissionScopes: [],
                authorizedObjectIds: [],
            };
            t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
            try {
                const first = await store.createSession(principal, "standalone", "Oldest");
                t.mock.timers.tick(1000);
                const second = await store.createSession(principal, "assistant", "Middle");
                t.mock.timers.tick(1000);
                const third = await store.createSession(principal, "standalone", "Newest");
                assert.deepEqual(
                    (await store.listSessions(principal)).map((s) => s.id),
                    [third.id, second.id, first.id],
                );
                assert.deepEqual(await store.listSessions({ ...principal, id: randomUUID() }), []);
                assert.deepEqual(
                    await store.listSessions({ ...principal, tenantId: randomUUID() }),
                    [],
                );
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
                    sessionId: first.id,
                    message: "history",
                    contextSnapshotId: snapshotId,
                    clientRequestId: randomUUID(),
                });
                assert.equal((await store.requireSession(first.id, principal)).title, "Oldest");
                const automatic = await store.createSession(principal, "standalone", "新会话");
                const firstRequest = {
                    principal,
                    sessionId: automatic.id,
                    contextSnapshotId: snapshotId,
                    message: "  查询\n" + "数".repeat(21),
                    clientRequestId: randomUUID(),
                };
                const accepted = await store.createRun(firstRequest);
                const expectedTitle = "查询 " + "数".repeat(17) + "…";
                assert.equal(
                    (await store.requireSession(automatic.id, principal)).title,
                    expectedTitle,
                );
                assert.equal((await store.createRun(firstRequest)).created, false);
                await store.finishRun(accepted.run.id, "completed", {});
                const later = await store.createRun({
                    ...firstRequest,
                    message: "第二条消息",
                    clientRequestId: randomUUID(),
                });
                assert.equal(
                    (await store.requireSession(automatic.id, principal)).title,
                    expectedTitle,
                );
                await store.finishRun(later.run.id, "completed", {});
                await store.deleteSession(automatic.id, principal);
                await store.appendEvent(run.id, "run.started", {
                    modelConfigVersion: "private-payload",
                });
                await store.appendEvent(run.id, "tool.started", {
                    toolCallId: "call",
                    toolName: "approved_tool",
                    arguments: "private-payload",
                });
                await store.finishRun(
                    run.id,
                    "failed",
                    { code: "TEST_ERROR", message: "private-payload" },
                    "TEST_ERROR",
                );
                const history = await store.listMessages(first.id, principal);
                assert.equal(history[0].role, "user");
                assert.equal(history[1].runStatus, "failed");
                assert.ok(Number.isSafeInteger(history[1].runDurationMs));
                assert.ok(history[1].runDurationMs >= 0);
                assert.deepEqual(history[1].executionEvents[0].data, {
                    toolCallId: "call",
                    toolName: "approved_tool",
                });
                assert.equal(JSON.stringify(history).includes("private-payload"), false);
                await assert.rejects(async () =>
                    store.listMessages(first.id, { ...principal, tenantId: randomUUID() }),
                );
                await store.deleteSession(third.id, principal);
                assert.deepEqual(
                    (await store.listSessions(principal)).map((s) => s.id),
                    [second.id, first.id],
                );
            } finally {
                t.mock.timers.reset();
                await storage?.close();
            }
        },
    );
}
