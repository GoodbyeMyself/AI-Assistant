/** 验证 persistence 的行为与边界。 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createPostgresStorage } from "../../apps/agent-server/dist/index.js";
import { PostgresMcpConnectionRepository } from "../../apps/agent-server/dist/modules/mcp/connection-repository.js";
import { McpConnectionService } from "../../apps/agent-server/dist/modules/mcp/connection-service.js";
import { a2uiFormInputSchema, createA2uiForm } from "../../packages/contracts/dist/index.js";

const databaseUrl = process.env["TEST_DATABASE_URL"];
if (!databaseUrl)
    throw new Error("TEST_DATABASE_URL is required; use a dedicated local test database.");
if (!new URL(databaseUrl).pathname.endsWith("_test"))
    throw new Error("Persistence tests require a dedicated database with a name ending in _test.");

test("PostgreSQL restores A2UI forms, rolls back invalid responses and consumes a submission once", async () => {
    const principal = {
        id: `form-${randomUUID()}`,
        tenantId: `test-${randomUUID()}`,
        displayName: "Form test",
        permissionScopes: [],
        authorizedObjectIds: [],
        authorizationRef: "test",
    };
    let storage = await createPostgresStorage(databaseUrl, "test@1");
    let sessionId;
    try {
        const session = await storage.store.createSession(principal, "standalone", "Durable form");
        sessionId = session.id;
        const snapshotId = randomUUID();
        await storage.store.saveSnapshot({
            id: snapshotId,
            version: 1,
            ownerId: principal.id,
            tenantId: principal.tenantId,
            mode: "standalone",
            capturedAt: new Date().toISOString(),
            context: { user: { id: principal.id }, permissions: { scopes: [] } },
        });
        const { run } = await storage.store.createRun({
            principal,
            sessionId,
            contextSnapshotId: snapshotId,
            message: "Create record",
            clientRequestId: "start-form",
        });
        const form = createA2uiForm(
            a2uiFormInputSchema.parse({
                type: "object",
                additionalProperties: false,
                properties: { label: { type: "string", minLength: 1, maxLength: 40 } },
                required: ["label"],
                "x-a2ui-form": { version: 1, title: "Create record" },
            }),
            {
                surfaceId: randomUUID(),
                serverId: "test-mcp",
                toolName: "create_record",
                schemaDigest: "a".repeat(64),
            },
            {},
        );
        const pending = {
            id: randomUUID(),
            reason: "a2ui_form",
            form,
            expiresAt: new Date(Date.now() + 60000).toISOString(),
        };
        await storage.store.registerInterrupts(run.id, [pending]);
        await storage.store.finishRun(run.id, "interrupted", { interrupts: [pending] });
        await storage.close();
        storage = await createPostgresStorage(databaseUrl, "test@1");
        assert.deepEqual(
            (await storage.store.listPendingInterrupts(sessionId, principal))[0].form,
            form,
        );
        await assert.rejects(
            storage.store.listPendingInterrupts(sessionId, { ...principal, id: "other" }),
            { code: "NOT_FOUND" },
        );
        await assert.rejects(
            storage.store.createResumeRun({
                principal,
                interruptedRunId: run.id,
                response: {
                    interruptId: pending.id,
                    status: "resolved",
                    payload: { approved: true },
                    clientRequestId: "bypass",
                },
            }),
            { code: "INVALID_INPUT" },
        );
        assert.equal((await storage.store.listPendingInterrupts(sessionId, principal)).length, 1);
        const response = {
            interruptId: pending.id,
            status: "resolved",
            clientRequestId: "submit-once",
            payload: {
                form: {
                    action: {
                        name: "submit",
                        surfaceId: form.surfaceId,
                        sourceComponentId: "submit",
                        timestamp: new Date().toISOString(),
                        context: { values: { label: "Example" } },
                    },
                },
            },
        };
        const results = await Promise.all([
            storage.store.createResumeRun({ principal, interruptedRunId: run.id, response }),
            storage.store.createResumeRun({ principal, interruptedRunId: run.id, response }),
        ]);
        assert.equal(results.filter((value) => value.created).length, 1);
        assert.equal(results[0].run.id, results[1].run.id);
        assert.equal((await storage.store.listPendingInterrupts(sessionId, principal)).length, 0);
        await storage.store.finishRun(results[0].run.id, "cancelled", {});
    } finally {
        const db = storage.store.pool;
        if (sessionId) {
            await db.query(
                "DELETE FROM assistant.events WHERE run_id IN (SELECT id FROM assistant.runs WHERE tenant_id=$1)",
                [principal.tenantId],
            );
            await db.query("DELETE FROM assistant.messages WHERE session_id=$1", [sessionId]);
            await db.query("DELETE FROM assistant.interrupts WHERE session_id=$1", [sessionId]);
            await db.query("DELETE FROM assistant.runs WHERE tenant_id=$1", [principal.tenantId]);
            await db.query("DELETE FROM assistant.sessions WHERE id=$1", [sessionId]);
        }
        await db.query("DELETE FROM assistant.context_snapshots WHERE tenant_id=$1", [
            principal.tenantId,
        ]);
        await db.query("DELETE FROM assistant.audit_events WHERE tenant_id=$1", [
            principal.tenantId,
        ]);
        await storage.close();
    }
});

test("PostgreSQL MCP registry preserves managed connections after restart and rejects stale writes", async () => {
    const principal = {
        id: `mcp-${randomUUID()}`,
        tenantId: `test-${randomUUID()}`,
        displayName: "MCP registry test",
        permissionScopes: ["platform:admin"],
        authorizedObjectIds: [],
        authorizationRef: "test",
    };
    const id = `test-${randomUUID()}`;
    let storage = await createPostgresStorage(databaseUrl, "test@1");
    let original;
    let hasOriginal = false;
    try {
        const exists = await storage.store.pool.query(
            "SELECT to_regclass('assistant.mcp_configuration') AS relation",
        );
        if (exists.rows[0].relation) {
            const previous = await storage.store.pool.query(
                "SELECT record FROM assistant.mcp_configuration WHERE id='deployment'",
            );
            original = previous.rows[0]?.record;
            hasOriginal = !!original;
        }
        let service = new McpConnectionService(
            new PostgresMcpConnectionRepository(storage.store.pool),
            {},
        );
        await service.initialize();
        const revision = service.list(principal).revision;
        const value = {
            revision,
            serverId: id,
            name: "持久化测试",
            endpoint: "https://mcp.example.com/mcp",
            authProfileId: "public",
        };
        await service.save(value, principal);
        await storage.close();
        storage = await createPostgresStorage(databaseUrl, "test@1");
        service = new McpConnectionService(
            new PostgresMcpConnectionRepository(storage.store.pool),
            {},
        );
        await service.initialize();
        assert.equal(
            service.list(principal).connections.find((c) => c.serverId === id).name,
            "持久化测试",
        );
        const stale = new McpConnectionService(
            new PostgresMcpConnectionRepository(storage.store.pool),
            {},
        );
        await stale.initialize();
        await service.save({ ...value, revision: revision + 1, name: "新名称" }, principal, id);
        await assert.rejects(
            stale.save({ ...value, revision: revision + 1, name: "过期写入" }, principal, id),
            { code: "MCP_CONFIGURATION_CONFLICT" },
        );
        const record = await storage.store.pool.query(
            "SELECT record FROM assistant.mcp_configuration WHERE id='deployment'",
        );
        assert.equal(
            record.rows[0].record.connections.find((c) => c.config.serverId === id).config.name,
            "新名称",
        );
        const audit = await storage.store.pool.query(
            "SELECT action FROM assistant.audit_events WHERE tenant_id=$1",
            [principal.tenantId],
        );
        assert.deepEqual(audit.rows.map((row) => row.action).sort(), [
            "mcp.connection.created",
            "mcp.connection.updated",
        ]);
    } finally {
        if (hasOriginal)
            await storage.store.pool.query(
                "UPDATE assistant.mcp_configuration SET revision=$1,record=$2 WHERE id='deployment'",
                [original.revision, JSON.stringify(original)],
            );
        else
            await storage.store.pool.query(
                "DELETE FROM assistant.mcp_configuration WHERE id='deployment'",
            );
        await storage.store.pool.query("DELETE FROM assistant.audit_events WHERE tenant_id=$1", [
            principal.tenantId,
        ]);
        await storage.close();
    }
});

test("PostgreSQL commits sessions/events/audit/checkpoints and preserves isolation after reopen", async () => {
    const principal = {
        id: `test-${randomUUID()}`,
        tenantId: `test-${randomUUID()}`,
        displayName: "Persistence test",
        permissionScopes: [],
        authorizedObjectIds: ["object-1"],
        authorizationRef: "test",
    };
    const other = { ...principal, id: `other-${randomUUID()}` };
    const otherTenant = { ...principal, tenantId: `other-${randomUUID()}` };
    let storage = await createPostgresStorage(databaseUrl, "test@1");
    let threadId;
    let sessionId;
    const snapshotId = randomUUID();
    try {
        await assert.rejects(createPostgresStorage(databaseUrl, "test@1"), /runner lease/);
        const session = await storage.store.createSession(
            principal,
            "standalone",
            "Durable conversation",
        );
        sessionId = session.id;
        threadId = session.threadId;
        await storage.store.saveSnapshot({
            id: snapshotId,
            version: 1,
            ownerId: principal.id,
            tenantId: principal.tenantId,
            mode: "standalone",
            capturedAt: new Date().toISOString(),
            context: { user: { id: principal.id }, permissions: { scopes: [] } },
        });
        const input = {
            principal,
            sessionId,
            contextSnapshotId: snapshotId,
            clientRequestId: randomUUID(),
            message: "Remember this conversation",
        };
        const results = await Promise.all([
            storage.store.createRun(input),
            storage.store.createRun(input),
        ]);
        assert.equal(results.filter((value) => value.created).length, 1);
        assert.equal(results[0].run.id, results[1].run.id);
        const run = results[0].run;
        await assert.rejects(storage.store.createRun({ ...input, clientRequestId: randomUUID() }), {
            code: "RUN_CONFLICT",
        });
        await assert.rejects(storage.store.requireSession(sessionId, other), { code: "NOT_FOUND" });
        await assert.rejects(storage.store.requireRun(run.id, otherTenant), { code: "NOT_FOUND" });
        await storage.store.setRunStatus(run.id, "running");
        const events = await Promise.all(
            Array.from({ length: 6 }, (_, index) =>
                storage.store.appendEvent(run.id, "message.delta", { delta: `part-${index}` }),
            ),
        );
        assert.deepEqual(
            events.map((event) => event.sequence).sort((a, b) => a - b),
            [1, 2, 3, 4, 5, 6],
        );
        await storage.store.addMessage({
            sessionId,
            runId: run.id,
            role: "assistant",
            content: "Durable reply",
            evidenceRefs: [],
        });
        const referenceId = `ref-${randomUUID()}`;
        await storage.store.addEvidence(run, {
            id: randomUUID(),
            referenceId,
            source: { type: "record", id: "object-1" },
            collectedAt: new Date().toISOString(),
        });
        await storage.store.finishRun(run.id, "completed", { evidenceRefs: [referenceId] });
        const config = { configurable: { thread_id: threadId, checkpoint_ns: "" } };
        await storage.checkpointer.put(
            config,
            {
                v: 4,
                id: randomUUID(),
                ts: new Date().toISOString(),
                channel_values: { messages: ["durable memory"] },
                channel_versions: { messages: 1 },
                versions_seen: {},
            },
            { source: "input", step: -1, parents: {} },
            { messages: 1 },
        );
        const unfinished = await storage.store.createRun({
            ...input,
            clientRequestId: randomUUID(),
            message: "Interrupted by restart",
        });
        await storage.store.setRunStatus(unfinished.run.id, "running");
        await storage.close();
        storage = await createPostgresStorage(databaseUrl, "test@1");
        assert.equal((await storage.store.requireSession(sessionId, principal)).threadId, threadId);
        assert.equal(
            (await storage.store.listMessages(sessionId, principal)).filter(
                (message) => message.role === "assistant",
            )[0].content,
            "Durable reply",
        );
        const replay = await storage.store.listEvents(run.id, principal, `${run.id}:3`);
        assert.deepEqual(
            replay.map((event) => event.sequence),
            [4, 5, 6, 7],
        );
        await assert.rejects(storage.store.listEvents(run.id, principal, "unknown"), {
            code: "EVENT_CURSOR_EXPIRED",
        });
        assert.equal(
            (await storage.store.getEvidence(referenceId, principal)).source.id,
            "object-1",
        );
        assert.equal(
            (await storage.store.requireRun(unfinished.run.id, principal)).errorCode,
            "SERVER_RESTARTED",
        );
        assert.equal(
            (await storage.store.listEvents(unfinished.run.id, principal)).at(-1).type,
            "run.failed",
        );
        assert.deepEqual(
            (await storage.checkpointer.getTuple(config)).checkpoint.channel_values.messages,
            ["durable memory"],
        );
        const audit = await storage.store.pool.query(
            "SELECT action FROM assistant.audit_events WHERE tenant_id=$1",
            [principal.tenantId],
        );
        assert.ok(audit.rows.some((row) => row.action === "session.created"));
        assert.ok(audit.rows.some((row) => row.action === "run.completed"));
        await assert.rejects(storage.store.requireSession(sessionId, otherTenant), {
            code: "NOT_FOUND",
        });
    } finally {
        // Delete only this test's random tenant and thread, never shared schema or volumes.
        if (threadId) await storage.checkpointer.deleteThread(threadId);
        if (sessionId) {
            const db = storage.store.pool;
            await db.query("DELETE FROM assistant.evidence WHERE tenant_id=$1", [
                principal.tenantId,
            ]);
            await db.query(
                "DELETE FROM assistant.events WHERE run_id IN (SELECT id FROM assistant.runs WHERE tenant_id=$1)",
                [principal.tenantId],
            );
            await db.query("DELETE FROM assistant.messages WHERE session_id=$1", [sessionId]);
            await db.query("DELETE FROM assistant.interrupts WHERE session_id=$1", [sessionId]);
            await db.query("DELETE FROM assistant.runs WHERE tenant_id=$1", [principal.tenantId]);
            await db.query("DELETE FROM assistant.sessions WHERE id=$1", [sessionId]);
        }
        await storage.store.pool.query(
            "DELETE FROM assistant.context_snapshots WHERE tenant_id=$1",
            [principal.tenantId],
        );
        await storage.store.pool.query("DELETE FROM assistant.audit_events WHERE tenant_id=$1", [
            principal.tenantId,
        ]);
        await storage.close();
    }
});

test("PostgreSQL model registry encrypts credentials, persists without environment model keys, rejects stale edits", async () => {
    const { PostgresModelRepository } =
        await import("../../apps/agent-server/dist/modules/model/model-repository.js");
    const { ModelService } =
        await import("../../apps/agent-server/dist/modules/model/model-service.js");
    const { randomBytes } = await import("node:crypto");
    const principal = {
        id: randomUUID(),
        tenantId: "model-" + randomUUID(),
        displayName: "test",
        permissionScopes: ["platform:admin"],
        authorizedObjectIds: [],
        authorizationRef: "test",
    };
    const env = { MODEL_ENCRYPTION_KEY: randomBytes(32).toString("hex") };
    const storage = await createPostgresStorage(databaseUrl, "test@1");
    const { testProviders } = await import("../helpers/model-provider-packages.mjs");
    const providers = await testProviders();
    let original;
    try {
        const exists = await storage.store.pool.query(
            "SELECT to_regclass('assistant.model_configuration') AS relation",
        );
        if (exists.rows[0].relation) {
            const result = await storage.store.pool.query(
                "SELECT record FROM assistant.model_configuration WHERE id='deployment'",
            );
            original = result.rows[0]?.record;
        }
        // Dedicated _test database only; restore its prior singleton in finally.
        if (original)
            await storage.store.pool.query(
                "DELETE FROM assistant.model_configuration WHERE id='deployment'",
            );
        let service = new ModelService(
            new PostgresModelRepository(storage.store.pool),
            env,
            async () => {},
            undefined,
            providers,
        );
        await service.initialize();
        const value = {
            revision: 0,
            id: "postgres-model",
            name: "持久化模型",
            provider: "qwen",
            model: "qwen-plus",
            region: "cn",
            apiKey: "test-only-postgres-key",
            enabled: true,
            isDefault: true,
            maxTokens: 2048,
            temperature: 0,
        };
        await service.save(value, principal);
        const stored = await storage.store.pool.query(
            "SELECT record FROM assistant.model_configuration WHERE id='deployment'",
        );
        assert.equal(JSON.stringify(stored.rows).includes(value.apiKey), false);
        service = new ModelService(
            new PostgresModelRepository(storage.store.pool),
            env,
            async () => {},
            undefined,
            providers,
        );
        await service.initialize();
        assert.equal(service.version(), "postgres-model@1~2");
        const stale = new ModelService(
            new PostgresModelRepository(storage.store.pool),
            env,
            async () => {},
            undefined,
            providers,
        );
        await stale.initialize();
        await service.save(
            { ...value, revision: 1, name: "更新模型" },
            principal,
            "postgres-model",
        );
        await assert.rejects(stale.save({ ...value, revision: 1 }, principal, "postgres-model"), {
            code: "MODEL_CONFIGURATION_CONFLICT",
        });
        const audits = await storage.store.pool.query(
            "SELECT action FROM assistant.audit_events WHERE tenant_id=$1",
            [principal.tenantId],
        );
        assert.equal(audits.rows.length, 2);
    } finally {
        await storage.store.pool.query(
            "DELETE FROM assistant.model_configuration WHERE id='deployment'",
        );
        if (original)
            await storage.store.pool.query(
                "INSERT INTO assistant.model_configuration(id,revision,record) VALUES('deployment',$1,$2)",
                [original.revision, JSON.stringify(original)],
            );
        await storage.store.pool.query("DELETE FROM assistant.audit_events WHERE tenant_id=$1", [
            principal.tenantId,
        ]);
        await storage.close();
    }
});

test("PostgreSQL token aggregates, paging, tenant boundaries and unfinished recovery match memory", async () => {
    const { PostgresUsageRepository, MemoryUsageRepository } =
        await import("../../apps/agent-server/dist/modules/usage/usage-repository.js");
    const { UsageService } =
        await import("../../apps/agent-server/dist/modules/usage/usage-service.js");
    const tenantId = "usage-" + randomUUID(),
        otherTenant = "other-" + randomUUID();
    const principal = {
        id: "user",
        tenantId,
        displayName: "Usage admin",
        permissionScopes: ["platform:admin"],
        authorizedObjectIds: [],
        authorizationRef: "test",
    };
    const storage = await createPostgresStorage(databaseUrl, "test@1");
    try {
        const repo = new PostgresUsageRepository(storage.store.pool),
            memory = new MemoryUsageRepository();
        await repo.initialize();
        const service = new UsageService(repo),
            reference = new UsageService(memory);
        const base = {
            tenantId,
            userId: "user",
            userName: "User",
            source: "conversation",
            modelId: "usage-" + randomUUID(),
            modelVersion: "deepseek@1",
            modelName: "DeepSeek",
            provider: "deepseek",
            model: "test-model",
            outcome: "running",
        };
        const records = [
            { ...base, id: randomUUID(), startedAt: "2026-10-24T16:00:00.000Z" },
            {
                ...base,
                id: randomUUID(),
                startedAt: "2026-10-25T15:59:59.999Z",
                userId: "another",
                userName: "Another",
                source: "connection-test",
                modelId: "qwen",
                modelName: "Qwen",
                provider: "qwen",
            },
            { ...base, id: randomUUID(), startedAt: "2026-10-25T16:00:00.000Z" },
            {
                ...base,
                id: randomUUID(),
                tenantId: otherTenant,
                startedAt: "2026-10-25T00:00:00.000Z",
            },
        ];
        for (const r of records)
            for (const target of [repo, memory]) {
                await target.start(r);
                await target.finish({
                    ...r,
                    outcome: "succeeded",
                    inputTokens: 20,
                    outputTokens: 5,
                    totalTokens: 25,
                    cachedInputTokens: 10,
                });
                await target.finish({
                    ...r,
                    outcome: "succeeded",
                    inputTokens: 200,
                    outputTokens: 50,
                    totalTokens: 250,
                });
            }
        const platformQuery = {
            scope: "platform",
            from: "2026-10-25",
            to: "2026-10-26",
            modelId: base.modelId,
        };
        const platform = await service.report(platformQuery, principal);
        const expectedPlatform = await reference.report(platformQuery, principal);
        assert.equal(platform.scope, "platform");
        assert.equal(platform.totals.calls, 3);
        assert.equal(platform.totals.totalTokens, 75);
        assert.equal(platform.users.length, 2);
        assert.equal(new Set(platform.users.map((r) => r.key)).size, 2);
        assert.deepEqual(platform.totals, expectedPlatform.totals);
        assert.deepEqual(platform.trend, expectedPlatform.trend);
        assert.deepEqual(
            [...platform.users].sort((a, b) => a.key.localeCompare(b.key)),
            [...expectedPlatform.users].sort((a, b) => a.key.localeCompare(b.key)),
        );
        await assert.rejects(
            service.report(platformQuery, { ...principal, permissionScopes: [] }),
            {
                code: "FORBIDDEN",
            },
        );

        /** 规范化当前状态。 */
        const normalize = (r) => ({
            ...r,
            details: r.details.map((d) => ({ ...d })).sort((a, b) => a.id.localeCompare(b.id)),
            modelOptions: [...r.modelOptions].sort((a, b) => a.id.localeCompare(b.id)),
            userOptions: [...r.userOptions].sort((a, b) => a.id.localeCompare(b.id)),
            models: [...r.models].sort((a, b) => a.key.localeCompare(b.key)),
            users: [...r.users].sort((a, b) => a.key.localeCompare(b.key)),
        });
        for (const interval of ["day", "week", "month"]) {
            const query = { from: "2026-10-25", to: "2026-10-26", interval };
            assert.deepEqual(
                normalize(await service.report(query, principal)),
                normalize(await reference.report(query, principal)),
            );
        }
        const page = await service.report(
            { from: "2026-10-25", to: "2026-10-26", pageSize: 1, page: 1 },
            principal,
        );
        assert.equal(page.details.length, 1);
        assert.equal(page.totals.calls, 2);
        assert.equal(page.totals.totalTokens, 50);
        const own = await service.report(
            { from: "2026-10-25", to: "2026-10-26" },
            { ...principal, id: "user", permissionScopes: [] },
        );
        assert.equal(own.totals.calls, 2);
        assert.equal(own.userOptions.length, 1);
        assert.equal(
            (
                await service.report(
                    { from: "2026-10-25", to: "2026-10-26", modelId: "' OR 1=1 --" },
                    principal,
                )
            ).totals.calls,
            0,
        );
        const pending = { ...base, id: randomUUID(), startedAt: "2026-10-26T00:00:00.000Z" };
        await repo.start(pending);
        await repo.initialize();
        const recovered = await storage.store.pool.query(
            "SELECT outcome,record FROM assistant.token_usage WHERE id=$1",
            [pending.id],
        );
        assert.equal(recovered.rows[0].outcome, "unknown");
        assert.equal(recovered.rows[0].record.totalTokens, undefined);
    } finally {
        await storage.store.pool.query(
            "DELETE FROM assistant.token_usage WHERE tenant_id IN ($1,$2)",
            [tenantId, otherTenant],
        );
        await storage.close();
    }
});
