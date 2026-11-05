/** 验证 governance 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { TracePayloadCodec } from "../../apps/agent-server/dist/modules/traces/security/payload.js";
import { TraceRepository } from "../../apps/agent-server/dist/modules/traces/persistence/repository.js";
import { TraceService } from "../../apps/agent-server/dist/modules/traces/service.js";
import { InMemoryAgentStore } from "../../apps/agent-server/dist/modules/session/persistence/store.js";
import { createPostgresStorage } from "../../apps/agent-server/dist/composition/postgres-storage.js";
import { createApiHandler } from "../../apps/agent-server/dist/http/api.js";
import { ServiceError } from "../../apps/agent-server/dist/shared/errors.js";
import { HttpProfileIdentityProvider } from "../../apps/agent-server/dist/modules/identity/http-profile-identity.js";
import { readTraceRetentionDays } from "../../apps/agent-server/dist/modules/traces/governance/retention.js";

const initialNow = Date.parse("2026-10-30T12:00:00.000Z");
const oldTime = new Date(initialNow - 40 * 86400000).toISOString();

test("platform admin has all governance capabilities without deployment-specific scopes", async () => {
    const f = await fixture();
    try {
        const policy = await f.service.governancePolicy(f.admin);
        assert.equal(policy.canExport, true);
        assert.equal(policy.canReadContent, true);
        assert.equal(policy.canCleanup, true);
        await f.service.previewCleanup(f.admin);
    } finally {
        await f.close();
    }
});

/** 提供fixture。 */
async function fixture(backend = "memory") {
    if (backend === "postgres")
        assert.ok(new URL(process.env.TEST_DATABASE_URL).pathname.endsWith("_test"));
    const storage =
        backend === "postgres"
            ? await createPostgresStorage(process.env.TEST_DATABASE_URL, "governance@1")
            : undefined;
    const store = storage?.store ?? new InMemoryAgentStore();
    const repository = new TraceRepository(storage?.store.pool);
    await repository.initialize();
    const user = {
        id: randomUUID(),
        tenantId: randomUUID(),
        displayName: "Governance test",
        permissionScopes: [],
        authorizedObjectIds: [],
    };
    const admin = { ...user, id: randomUUID(), permissionScopes: ["platform:admin"] };
    const auditor = {
        ...admin,
        permissionScopes: ["platform:admin"],
    };
    const codec = new TracePayloadCodec(randomBytes(32).toString("hex"));
    let now = initialNow;
    const service = new TraceService(repository, codec, store, 30, () => now);
    const session = await store.createSession(user, "standalone"),
        snapshotId = randomUUID();
    await store.saveSnapshot({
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
    const { run } = await store.createRun({
        principal: user,
        sessionId: session.id,
        message: "Keep the original message",
        contextSnapshotId: snapshotId,
        clientRequestId: randomUUID(),
    });
    await service.begin(run);

    /** 提供insert。 */
    const insert = async ({
        finishedAt = oldTime,
        status = "completed",
        text = "technical snapshot",
    } = {}) => {
        const id = randomUUID();
        const span = {
            id,
            runId: run.id,
            kind: "model",
            name: "test model",
            startedAt: finishedAt,
            finishedAt,
            status,
            input: codec.capture({ prompt: text }, `${user.tenantId}:${run.id}:${id}:input`),
            output: codec.capture({ answer: text }, `${user.tenantId}:${run.id}:${id}:output`),
        };
        await repository.put(span);
        return span;
    };
    return {
        store,
        repository,
        service,
        codec,
        user,
        admin,
        auditor,
        session,
        run,
        insert,
        setNow: (value) => {
            now = value;
        },
        clock: () => now,
        close: async () => storage?.close(),
        pool: storage?.store.pool,
    };
}

for (const backend of ["memory", "postgres"]) {
    test(
        `${backend}: expired bodies are denied before cleanup; exact cleanup preserves history and is idempotent`,
        { skip: backend === "postgres" && !process.env.TEST_DATABASE_URL },
        async () => {
            const f = await fixture(backend);
            try {
                const span = await f.insert();
                await f.store.finishRun(f.run.id, "completed", {});
                assert.equal(await f.store.getRunRetentionStatus(f.run.id, f.auditor), "completed");
                await assert.rejects(async () => f.store.getRunRetentionStatus(f.run.id, f.user), {
                    code: "FORBIDDEN",
                });
                assert.equal(
                    await f.store.getRunRetentionStatus(f.run.id, {
                        ...f.auditor,
                        tenantId: "other",
                    }),
                    undefined,
                );
                const beforeMessages = await f.store.listMessages(f.session.id, f.user);
                await assert.rejects(f.service.content(f.run.id, span.id, "input", f.auditor), {
                    code: "TRACE_CONTENT_EXPIRED",
                });
                assert.equal(
                    (await f.service.detail(f.run.id, null, f.admin)).spans[0].input.state,
                    "expired",
                );
                const plan = await f.service.previewCleanup(f.auditor);
                assert.equal(plan.spanCount, 1);
                assert.equal(plan.payloadCount, 2);
                assert.equal(JSON.stringify(plan).includes("technical snapshot"), false);
                const results = await Promise.all(
                    [0, 1].map(() =>
                        f.service.executeCleanup(
                            plan.id,
                            { confirmationDigest: plan.confirmationDigest },
                            f.auditor,
                        ),
                    ),
                );
                assert.deepEqual(results[0], results[1]);
                const stored = await f.repository.span(span.id, f.run.id);
                assert.equal(stored.input.state, "expired");
                assert.equal(stored.input.encrypted, undefined);
                assert.equal(stored.output.encrypted, undefined);
                assert.equal(stored.input.digest, span.input.digest);
                assert.deepEqual(await f.store.listMessages(f.session.id, f.user), beforeMessages);
                assert.equal((await f.service.detail(f.run.id, null, f.admin)).spans.length, 1);
                if (f.pool) {
                    const count = await f.pool.query(
                        "SELECT count(*) AS count FROM assistant.audit_events WHERE action='trace.cleanup.completed' AND resource_id=$1",
                        [`${plan.id}:2`],
                    );
                    assert.equal(Number(count.rows[0].count), 1);
                } else
                    assert.equal(
                        f.repository.accesses.filter((a) => a.action === "trace.cleanup.completed")
                            .length,
                        1,
                    );
            } finally {
                await f.close();
            }
        },
    );
}

test("administrators export without deployment scopes; ordinary users are denied and checksum covers payload", async () => {
    const f = await fixture();
    try {
        const span = await f.insert({ finishedAt: new Date(initialNow - 86400000).toISOString() });
        await f.store.finishRun(f.run.id, "completed", {});
        await assert.rejects(f.service.exportRun(f.run.id, { includeContent: false }, f.user), {
            code: "FORBIDDEN",
        });
        const exporter = {
            ...f.admin,
            permissionScopes: ["platform:admin"],
        };
        const metadata = await f.service.exportRun(f.run.id, { includeContent: false }, exporter);
        assert.equal(JSON.stringify(metadata).includes("technical snapshot"), false);
        assert.equal(JSON.stringify(metadata).includes("encrypted"), false);
        await assert.rejects(f.service.exportRun(f.run.id, { includeContent: true }, f.user), {
            code: "FORBIDDEN",
        });
        const full = await f.service.exportRun(f.run.id, { includeContent: true }, f.auditor);
        assert.equal(full.payload.spans[0].inputContent.prompt, "technical snapshot");
        assert.equal(
            full.checksum.value,
            createHash("sha256").update(JSON.stringify(full.payload)).digest("hex"),
        );
        assert.equal(full.payload.spans[0].id, span.id);
        f.setNow(initialNow + 40 * 86400000);
        const expired = await f.service.exportRun(f.run.id, { includeContent: true }, f.auditor);
        assert.equal(expired.payload.spans[0].input.state, "expired");
        assert.equal(expired.payload.spans[0].inputContent, undefined);
    } finally {
        await f.close();
    }
});

test("cleanup cannot widen a preview, cross actor/tenant, change policy or consume a stale plan", async () => {
    const f = await fixture();
    try {
        const first = await f.insert(),
            second = await f.insert();
        await f.store.finishRun(f.run.id, "failed", {}, "TEST");
        const plan = await f.service.previewCleanup(f.auditor),
            body = { confirmationDigest: plan.confirmationDigest };
        await assert.rejects(f.service.previewCleanup(f.user), { code: "FORBIDDEN" });
        await assert.rejects(
            f.service.executeCleanup(plan.id, body, { ...f.auditor, id: "other" }),
            {
                code: "NOT_FOUND",
            },
        );
        await assert.rejects(
            f.service.executeCleanup(plan.id, body, { ...f.auditor, tenantId: "other" }),
            { code: "NOT_FOUND" },
        );
        await assert.rejects(
            f.service.executeCleanup(plan.id, { confirmationDigest: "0".repeat(64) }, f.auditor),
            { code: "CLEANUP_CONFIRMATION_INVALID" },
        );
        await assert.rejects(
            f.service.executeCleanup(plan.id, { ...body, cutoff: "2099-01-01" }, f.auditor),
            { code: "INVALID_INPUT" },
        );
        const changedPolicy = new TraceService(f.repository, f.codec, f.store, 60, f.clock);
        await assert.rejects(changedPolicy.executeCleanup(plan.id, body, f.auditor), {
            code: "CLEANUP_PLAN_CHANGED",
        });
        await f.repository.put({ ...second, errorCode: "CHANGED" });
        await assert.rejects(f.service.executeCleanup(plan.id, body, f.auditor), {
            code: "CLEANUP_PLAN_CHANGED",
        });
        assert.equal((await f.repository.span(first.id, f.run.id)).input.state, "captured");
        const fresh = await f.service.previewCleanup(f.auditor);
        f.setNow(initialNow + 11 * 60000);
        await assert.rejects(
            f.service.executeCleanup(
                fresh.id,
                { confirmationDigest: fresh.confirmationDigest },
                f.auditor,
            ),
            { code: "CLEANUP_PLAN_EXPIRED" },
        );
        assert.equal((await f.repository.span(first.id, f.run.id)).input.state, "captured");
    } finally {
        await f.close();
    }
});

test("exports fail as a whole on size, decryption or audit errors and recheck session deletion", async () => {
    const f = await fixture();
    try {
        const span = await f.insert({ finishedAt: new Date(initialNow - 86400000).toISOString() });
        await f.store.finishRun(f.run.id, "completed", {});
        const wrongKey = new TraceService(
            f.repository,
            new TracePayloadCodec(randomBytes(32).toString("hex")),
            f.store,
            30,
            f.clock,
        );
        await assert.rejects(wrongKey.exportRun(f.run.id, { includeContent: true }, f.auditor), {
            code: "TRACE_CONTENT_UNAVAILABLE",
        });
        const original = f.repository.exportSpans.bind(f.repository);
        f.repository.exportSpans = async () => Array(2001).fill(span);
        await assert.rejects(f.service.exportRun(f.run.id, { includeContent: false }, f.auditor), {
            code: "TRACE_EXPORT_TOO_LARGE",
        });
        f.repository.exportSpans = original;
        const access = f.repository.access.bind(f.repository);
        f.repository.access = async (...args) => {
            if (args[2] === "trace.export.prepared") throw new Error("audit unavailable");
            return access(...args);
        };
        await assert.rejects(
            f.service.exportRun(f.run.id, { includeContent: true }, f.auditor),
            /audit unavailable/,
        );
        f.repository.access = async (...args) => {
            await access(...args);
            if (args[2] === "trace.export.prepared")
                await f.store.deleteSession(f.session.id, f.user);
        };
        await assert.rejects(f.service.exportRun(f.run.id, { includeContent: true }, f.auditor), {
            code: "NOT_FOUND",
        });
    } finally {
        await f.close();
    }
});

test("active runs and unfinished spans cannot be exported as a completed snapshot", async () => {
    const f = await fixture();
    try {
        await f.insert({ status: "running" });
        await assert.rejects(f.service.exportRun(f.run.id, { includeContent: false }, f.auditor), {
            code: "TRACE_NOT_READY",
        });
        await f.store.finishRun(f.run.id, "completed", {});
        await assert.rejects(f.service.exportRun(f.run.id, { includeContent: false }, f.auditor), {
            code: "TRACE_NOT_READY",
        });
        assert.equal((await f.service.previewCleanup(f.auditor)).spanCount, 0);
    } finally {
        await f.close();
    }
});

for (const backend of ["memory", "postgres"]) {
    test(
        `${backend}: running/paused calls are preserved; deleted completed-session bodies can be cleaned`,
        { skip: backend === "postgres" && !process.env.TEST_DATABASE_URL },
        async () => {
            const paused = await fixture(backend);
            try {
                await paused.insert();
                await paused.store.setRunStatus(paused.run.id, "running");
                assert.equal((await paused.service.previewCleanup(paused.auditor)).spanCount, 0);
                await paused.store.finishRun(paused.run.id, "interrupted", {});
                assert.equal((await paused.service.previewCleanup(paused.auditor)).spanCount, 0);
                // A resumed operation uses a new Run. Never force this interrupted Run to completed.
                await paused.store.finishRun(paused.run.id, "completed", {});
                assert.equal(
                    (await paused.store.requireRun(paused.run.id, paused.user)).status,
                    "interrupted",
                );
                assert.equal((await paused.service.previewCleanup(paused.auditor)).spanCount, 0);
            } finally {
                await paused.close();
            }

            // Release the PostgreSQL runner lease before creating the independent completed Run.
            const completed = await fixture(backend);
            try {
                const span = await completed.insert();
                await completed.store.setRunStatus(completed.run.id, "running");
                await completed.store.finishRun(completed.run.id, "completed", {});
                await completed.store.deleteSession(completed.session.id, completed.user);
                assert.equal(
                    await completed.store.getRunRetentionStatus(
                        completed.run.id,
                        completed.auditor,
                    ),
                    "completed",
                );
                const plan = await completed.service.previewCleanup(completed.auditor);
                assert.equal(plan.spanCount, 1);
                await completed.service.executeCleanup(
                    plan.id,
                    { confirmationDigest: plan.confirmationDigest },
                    completed.auditor,
                );
                assert.equal(
                    (await completed.repository.span(span.id, completed.run.id)).input.encrypted,
                    undefined,
                );
            } finally {
                await completed.close();
            }
        },
    );
}

test("cleanup batches are bounded and audit failure leaves every body intact", async () => {
    const f = await fixture();
    try {
        for (let i = 0; i < 101; i++) await f.insert();
        await f.store.finishRun(f.run.id, "completed", {});
        const plan = await f.service.previewCleanup(f.auditor);
        assert.equal(plan.spanCount, 100);
        assert.equal(plan.hasMore, true);
        const original = f.repository.access.bind(f.repository);
        f.repository.access = async (...args) => {
            if (args[2] === "trace.cleanup.commit") throw new Error("audit unavailable");
            return original(...args);
        };
        await assert.rejects(
            f.service.executeCleanup(
                plan.id,
                { confirmationDigest: plan.confirmationDigest },
                f.auditor,
            ),
            /audit unavailable/,
        );
        assert.ok(
            (await f.repository.exportSpans(f.run.id, true)).every(
                (s) => s.input.state === "captured",
            ),
        );
        f.repository.access = original;
        await f.service.executeCleanup(
            plan.id,
            { confirmationDigest: plan.confirmationDigest },
            f.auditor,
        );
        assert.equal((await f.service.previewCleanup(f.auditor)).spanCount, 1);
    } finally {
        await f.close();
    }
});

test(
    "PostgreSQL cleanup rolls back bodies and plan if its completion audit fails",
    { skip: !process.env.TEST_DATABASE_URL },
    async () => {
        const f = await fixture("postgres");
        try {
            const span = await f.insert();
            await f.store.finishRun(f.run.id, "completed", {});
            const plan = await f.service.previewCleanup(f.auditor);
            await f.pool
                .query(`CREATE OR REPLACE FUNCTION assistant.trace_test_reject_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='trace.cleanup.completed' THEN RAISE EXCEPTION 'test audit failure'; END IF; RETURN NEW; END; $$;
      CREATE TRIGGER trace_test_reject_cleanup BEFORE INSERT ON assistant.audit_events FOR EACH ROW EXECUTE FUNCTION assistant.trace_test_reject_cleanup()`);
            await assert.rejects(
                f.service.executeCleanup(
                    plan.id,
                    { confirmationDigest: plan.confirmationDigest },
                    f.auditor,
                ),
            );
            assert.equal((await f.repository.span(span.id, f.run.id)).input.state, "captured");
            await f.pool.query(
                "DROP TRIGGER trace_test_reject_cleanup ON assistant.audit_events;DROP FUNCTION assistant.trace_test_reject_cleanup()",
            );
            assert.equal(
                (
                    await f.service.executeCleanup(
                        plan.id,
                        { confirmationDigest: plan.confirmationDigest },
                        f.auditor,
                    )
                ).payloadCount,
                2,
            );
        } finally {
            await f.pool.query(
                "DROP TRIGGER IF EXISTS trace_test_reject_cleanup ON assistant.audit_events;DROP FUNCTION IF EXISTS assistant.trace_test_reject_cleanup()",
            );
            await f.close();
        }
    },
);

test("HTTP export and cleanup enforce authentication, explicit input and private downloads", async () => {
    const f = await fixture();
    try {
        await f.insert({ finishedAt: new Date(initialNow - 86400000).toISOString() });
        await f.store.finishRun(f.run.id, "completed", {});
        const identity = {
            authenticate: async (auth) => {
                if (auth === "Bearer auditor") return f.auditor;
                if (auth === "Bearer admin") return f.admin;
                if (auth === "Bearer user") return f.user;
                throw new ServiceError("UNAUTHENTICATED", "denied", 401);
            },
        };
        const handler = createApiHandler({ identity, traces: f.service, service: {} });
        assert.equal(
            (await handler(new Request("http://local/api/v1/run-traces/policy"))).status,
            401,
        );

        /** 提供post。 */
        const post = (path, body, token = "auditor") =>
            handler(
                new Request(`http://local/api/v1/run-traces/${path}`, {
                    method: "POST",
                    headers: {
                        authorization: `Bearer ${token}`,
                        "content-type": "application/json",
                    },
                    body: JSON.stringify(body),
                }),
            );
        assert.equal(
            (await post(`${f.run.id}/export`, { includeContent: false }, "admin")).status,
            200,
        );
        assert.equal(
            (await post(`${f.run.id}/export`, { includeContent: true }, "admin")).status,
            200,
        );
        assert.equal(
            (await post(`${f.run.id}/export`, { includeContent: false }, "user")).status,
            403,
        );
        assert.equal(
            (await post(`${f.run.id}/export`, { includeContent: true }, "user")).status,
            403,
        );
        assert.equal((await post(`${f.run.id}/export`, {})).status, 400);
        const response = await post(`${f.run.id}/export`, { includeContent: false });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.match(response.headers.get("content-disposition"), /^attachment;/);
        assert.equal((await post("retention/preview", {}, "admin")).status, 200);
        assert.equal((await post("retention/preview", {}, "user")).status, 403);
        const policy = await handler(
            new Request("http://local/api/v1/run-traces/policy", {
                headers: { authorization: "Bearer auditor" },
            }),
        );
        assert.equal((await policy.json()).payloadRetentionDays, 30);
    } finally {
        await f.close();
    }
});

test("new trusted governance roles are explicit and retention configuration is bounded", async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({ id: "u", role: "ADMIN", name: "test", status: "ACTIVE" }),
    );
    const config = {
        endpoint: "http://127.0.0.1:8080/profile",
        allowedOrigin: "http://127.0.0.1:8080",
        cookieName: "session",
        tenantId: "t",
        localHttp: true,
        idPath: "id",
        displayNamePath: "name",
        rolePath: "role",
        statusPath: "status",
        activeStatus: "ACTIVE",
        adminRoles: ["ADMIN"],
    };
    const ordinary = await new HttpProfileIdentityProvider(config).authenticate(
        "Bearer test-token",
    );
    assert.deepEqual(ordinary.permissionScopes, ["platform:admin"]);
    const granted = await new HttpProfileIdentityProvider({
        ...config,
        traceExportRoles: ["ADMIN"],
        traceRetentionRoles: ["ADMIN"],
    }).authenticate("Bearer test-token");
    assert.ok(granted.permissionScopes.includes("platform:trace-export"));
    assert.ok(granted.permissionScopes.includes("platform:trace-retention"));
    assert.equal(granted.permissionScopes.includes("platform:trace-content"), false);
    assert.equal(readTraceRetentionDays({}), 30);
    assert.equal(readTraceRetentionDays({ RUN_TRACE_PAYLOAD_RETENTION_DAYS: "90" }), 90);
    for (const raw of ["0", "-1", "3651", "", "1.5"])
        assert.throws(() => readTraceRetentionDays({ RUN_TRACE_PAYLOAD_RETENTION_DAYS: raw }));
});
