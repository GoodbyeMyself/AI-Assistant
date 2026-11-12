/** 验证 operations 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { mkdtemp, rm, readFile, writeFile, mkdir, symlink, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import { TracePayloadCodec } from "../../apps/agent-server/dist/modules/traces/security/payload.js";
import { TraceRepository } from "../../apps/agent-server/dist/modules/traces/persistence/repository.js";
import { TraceService } from "../../apps/agent-server/dist/modules/traces/service.js";
import { TraceOperationsRepository } from "../../apps/agent-server/dist/modules/traces/operations/repository.js";
import { TraceOperationsService } from "../../apps/agent-server/dist/modules/traces/operations/service.js";
import { TraceArchiveStore } from "../../apps/agent-server/dist/modules/traces/archive/archive-store.js";
import {
    operationsConfigSchema,
    readTraceKeyring,
} from "../../apps/agent-server/dist/modules/traces/operations/config.js";
import { aggregateMetrics } from "../../apps/agent-server/dist/modules/traces/analytics/metrics.js";
import { spanFingerprint } from "../../apps/agent-server/dist/modules/traces/governance/retention.js";
import { InMemoryAgentStore } from "../../apps/agent-server/dist/modules/session/persistence/store.js";
import { createPostgresStorage } from "../../apps/agent-server/dist/composition/postgres-storage.js";
import { createApiHandler } from "../../apps/agent-server/dist/http/api.js";
import { ServiceError } from "../../apps/agent-server/dist/shared/errors.js";

const initial = Date.parse("2026-10-30T12:00:00Z");

test("platform admin can manage operations without extra deployment roles; ordinary users cannot", async () => {
    const f = await fixture();
    try {
        const policy = await f.operations.policy(f.admin);
        for (const key of [
            "canArchive",
            "canExport",
            "canReadContent",
            "canManageAlerts",
            "canRotateKeys",
        ])
            assert.equal(policy[key], true);
        await f.operations.keyInventory(f.admin);
        await f.operations.archives(new URLSearchParams(), f.admin);
        await assert.rejects(f.operations.policy(f.user), { code: "FORBIDDEN" });
        await assert.rejects(f.operations.archives(new URLSearchParams(), f.user), {
            code: "FORBIDDEN",
        });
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
            ? await createPostgresStorage(process.env.TEST_DATABASE_URL, "operations@1")
            : undefined;
    const store = storage?.store ?? new InMemoryAgentStore(),
        traces = new TraceRepository(storage?.store.pool);
    await traces.initialize();
    // Normal fixtures must not inherit the macOS /var -> /private/var system alias.
    const root = await mkdtemp(join(await realpath(tmpdir()), "trace-ops-"));
    const files = new TraceArchiveStore(root);
    await files.initialize();
    const old = randomBytes(32).toString("hex"),
        current = randomBytes(32).toString("hex");
    const codec = new TracePayloadCodec({ activeKeyId: "new", keys: { old, new: current } }),
        oldCodec = new TracePayloadCodec({ activeKeyId: "old", keys: { old } });
    const user = {
        id: randomUUID(),
        tenantId: randomUUID(),
        displayName: "Mock operations user",
        permissionScopes: [],
        authorizedObjectIds: [],
        authorizationRef: "mock-operations",
    };
    const admin = { ...user, id: randomUUID(), permissionScopes: ["platform:admin"] };
    const actor = {
        ...admin,
        permissionScopes: ["platform:admin"],
    };
    let now = initial;
    const config = operationsConfigSchema.parse({
        archiveRoot: root,
        archiveRetentionDays: 365,
        failureMinCalls: 2,
        slowModelMs: 1000,
        slowToolMs: 1000,
    });
    const service = new TraceService(traces, codec, store, 30, () => now),
        repository = new TraceOperationsRepository(traces, storage?.store.pool);
    await repository.initialize();
    const operations = new TraceOperationsService(
        repository,
        traces,
        service,
        files,
        codec,
        config,
        store,
        () => now,
    );
    const session = await store.createSession(user, "standalone"),
        snapshot = randomUUID();
    await store.saveSnapshot({
        id: snapshot,
        version: 1,
        ownerId: user.id,
        tenantId: user.tenantId,
        mode: "standalone",
        capturedAt: new Date(initial).toISOString(),
        context: {
            user: { id: user.id, displayName: user.displayName },
            permissions: { scopes: [] },
        },
    });
    const { run } = await store.createRun({
        principal: user,
        sessionId: session.id,
        message: "technical request",
        contextSnapshotId: snapshot,
        clientRequestId: randomUUID(),
    });
    // Recent calls in an older Run must still participate in scheduled alert evaluation.
    await service.begin({ ...run, createdAt: new Date(initial - 86400000).toISOString() });
    await store.finishRun(run.id, "completed", {});

    /** 提供insert。 */
    const insert = async ({
        status = "completed",
        duration = 2000,
        kind = "model",
        usage = { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    } = {}) => {
        const id = randomUUID(),
            binding = `${user.tenantId}:${run.id}:${id}`;
        const span = {
            id,
            runId: run.id,
            kind,
            name: "technical call",
            status,
            startedAt: new Date(now - duration - 1).toISOString(),
            finishedAt: new Date(now - 1).toISOString(),
            input: oldCodec.capture({ prompt: "technical body" }, binding + ":input"),
            output: oldCodec.capture({ result: "technical result" }, binding + ":output"),
            ...(usage ? { usage } : {}),
        };
        await traces.put(span);
        return span;
    };
    return {
        store,
        traces,
        files,
        codec,
        oldCodec,
        repository,
        operations,
        service,
        config,
        root,
        user,
        admin,
        actor,
        session,
        run,
        insert,
        now: () => now,
        setNow: (value) => {
            now = value;
        },
        pool: storage?.store.pool,
        close: async () => {
            await operations.close();
            await storage?.close();
            assert.equal(dirname(resolve(root)), await realpath(tmpdir()));
            assert.ok(basename(root).startsWith("trace-ops-"));
            await rm(root, { recursive: true, force: true });
        },
    };
}

test("archive directories accept temporary paths but reject links at the root and in ancestors", async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "trace-ops-path-"));
    try {
        const target = join(root, "target"),
            link = join(root, "linked");
        await mkdir(target);
        await new TraceArchiveStore(target).initialize();
        // A Windows junction needs no symbolic-link developer privilege.
        await symlink(target, link, process.platform === "win32" ? "junction" : "dir");
        await assert.rejects(new TraceArchiveStore(link).initialize(), /symbolic link/);
        await assert.rejects(
            new TraceArchiveStore(join(link, "nested")).initialize(),
            /symbolic link/,
        );
    } finally {
        assert.equal(dirname(resolve(root)), await realpath(tmpdir()));
        assert.ok(basename(root).startsWith("trace-ops-path-"));
        await rm(root, { recursive: true, force: true });
    }
});

test("versioned keys enforce identity, preserve digest and reject unversioned data or reused material", () => {
    const old = randomBytes(32).toString("hex"),
        next = randomBytes(32).toString("hex");
    const a = new TracePayloadCodec({ activeKeyId: "a", keys: { a: old } }),
        b = new TracePayloadCodec({ activeKeyId: "b", keys: { a: old, b: next } });
    const original = a.capture({ value: "safe" }, "tenant:run:span:input"),
        rotated = b.reencrypt(original, "tenant:run:span:input");
    assert.equal(original.keyId, "a");
    assert.equal(rotated.keyId, "b");
    assert.equal(rotated.digest, original.digest);
    assert.deepEqual(b.decode(rotated, "tenant:run:span:input"), { value: "safe" });
    assert.throws(() => a.decode(rotated, "tenant:run:span:input"));
    assert.throws(() => b.decode(rotated, "other:run:span:input"));
    const unversioned = { ...original };
    delete unversioned.keyId;
    assert.throws(() => b.decode(unversioned, "tenant:run:span:input"));
    assert.throws(() => new TracePayloadCodec({ activeKeyId: "b", keys: { a: old, b: old } }));
    assert.throws(() => new TracePayloadCodec({ activeKeyId: "missing", keys: { a: old } }));
});

test("aggregation reports percentile samples and provider-reported tokens without treating unknown as success", () => {
    const start = "2026-10-30T00:00:00.000Z";
    const rows = aggregateMetrics([
        {
            kind: "model",
            name: "v1",
            status: "completed",
            startedAt: start,
            finishedAt: "2026-10-30T00:00:00.100Z",
            usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
        },
        {
            kind: "model",
            name: "v1",
            status: "failed",
            startedAt: start,
            finishedAt: "2026-10-30T00:00:00.300Z",
        },
        {
            kind: "model",
            name: "v1",
            status: "unknown",
            startedAt: start,
            finishedAt: new Date(Date.parse(start) + 99999).toISOString(),
        },
    ]);
    assert.equal(rows[0].calls, 3);
    assert.equal(rows[0].failed, 1);
    assert.equal(rows[0].unknown, 1);
    assert.equal(rows[0].durationSamples, 2);
    assert.equal(rows[0].p50Ms, 200);
    assert.equal(rows[0].p95Ms, 290);
    assert.equal(rows[0].tokenReportedCalls, 1);
    assert.equal(rows[0].totalTokens, 3);
});

for (const backend of ["memory", "postgres"]) {
    test(
        `${backend}: managed encrypted archives survive online cleanup and source deletion, enforce authorization and expiry`,
        { skip: backend === "postgres" && !process.env.TEST_DATABASE_URL },
        async () => {
            const f = await fixture(backend);
            try {
                await f.insert();
                const request = { runId: f.run.id, requestId: randomUUID(), includeContent: true };
                const [archive, repeated] = await Promise.all([
                    f.operations.createArchive(request, f.actor),
                    f.operations.createArchive(request, f.actor),
                ]);
                assert.equal(archive.id, repeated.id);
                assert.equal(archive.status, "ready");
                const raw = await readFile(join(f.root, archive.id + ".json"), "utf8");
                assert.equal(raw.includes("technical body"), false);
                assert.equal(
                    (await f.operations.archives(new URLSearchParams(), f.actor)).items.length,
                    1,
                );
                await assert.rejects(f.operations.archiveDocument(archive.id, f.user), {
                    code: "FORBIDDEN",
                });
                await assert.rejects(
                    f.operations.archiveDocument(archive.id, { ...f.actor, tenantId: "other" }),
                    { code: "NOT_FOUND" },
                );
                await f.store.deleteSession(f.session.id, f.user);
                f.setNow(initial + 40 * 86400000);
                const plan = await f.service.previewCleanup(f.actor);
                await f.service.executeCleanup(
                    plan.id,
                    { confirmationDigest: plan.confirmationDigest },
                    f.actor,
                );
                const document = await f.operations.archiveDocument(archive.id, f.actor);
                assert.equal(document.payload.spans[0].inputContent.prompt, "technical body");
                assert.equal(
                    document.checksum.value,
                    createHash("sha256").update(JSON.stringify(document.payload)).digest("hex"),
                );
                await assert.rejects(
                    f.operations.purgeArchive(archive.id, { confirm: archive.id }, f.actor),
                    { code: "ARCHIVE_NOT_EXPIRED" },
                );
                f.setNow(initial + 366 * 86400000);
                await assert.rejects(f.operations.archiveDocument(archive.id, f.actor), {
                    code: "ARCHIVE_EXPIRED",
                });
                assert.equal(
                    (await f.operations.purgeArchive(archive.id, { confirm: archive.id }, f.actor))
                        .status,
                    "purged",
                );
                assert.equal(await f.files.exists(archive.id), false);
                assert.equal(
                    (await f.operations.purgeArchive(archive.id, { confirm: archive.id }, f.actor))
                        .status,
                    "purged",
                );
            } finally {
                await f.close();
            }
        },
    );
    test(
        `${backend}: metrics are tenant isolated; alert incidents deduplicate, acknowledge and recover`,
        { skip: backend === "postgres" && !process.env.TEST_DATABASE_URL },
        async () => {
            const f = await fixture(backend);
            try {
                await f.insert({ status: "failed" });
                await f.insert();
                const report = await f.operations.metrics(new URLSearchParams(), f.actor);
                assert.equal(report.groups[0].calls, 2);
                assert.equal(report.groups[0].totalTokens, 30);
                assert.equal(
                    (
                        await f.operations.metrics(new URLSearchParams(), {
                            ...f.actor,
                            tenantId: "other",
                        })
                    ).groups.length,
                    0,
                );
                await assert.rejects(
                    f.operations.metrics(new URLSearchParams("tenantId=other"), f.actor),
                    {
                        code: "INVALID_INPUT",
                    },
                );
                await f.operations.evaluate();
                await f.operations.evaluate();
                const incidents = (await f.operations.alerts(f.actor)).items;
                assert.equal(incidents.length, 2);
                const failure = incidents.find((a) => a.code === "MODEL_FAILURE_RATE");
                assert.equal(failure.value, 0.5);
                await assert.rejects(f.operations.acknowledge(failure.id, f.user), {
                    code: "FORBIDDEN",
                });
                await f.operations.acknowledge(failure.id, f.actor);
                await f.operations.evaluate();
                assert.equal(
                    (await f.operations.alerts(f.actor)).items.find((a) => a.id === failure.id)
                        .state,
                    "acknowledged",
                );
                f.setNow(initial + 360000);
                await f.operations.evaluate();
                assert.ok(
                    (await f.operations.alerts(f.actor)).items.every((a) => a.state === "resolved"),
                );
            } finally {
                await f.close();
            }
        },
    );
    test(
        `${backend}: key batch retries recover a lost completion write without rotating newly added records`,
        { skip: backend === "postgres" && !process.env.TEST_DATABASE_URL },
        async () => {
            const f = await fixture(backend);
            try {
                const span = await f.insert(),
                    plan = await f.operations.prepareRotation(f.actor),
                    body = { confirmationDigest: plan.confirmationDigest };
                const save = f.repository.saveRotation.bind(f.repository);
                let fail = true;
                f.repository.saveRotation = async (job) => {
                    if (job.completed !== undefined && fail) {
                        fail = false;
                        throw new Error("lost completion write");
                    }
                    return save(job);
                };
                await assert.rejects(f.operations.executeRotation(plan.id, body, f.actor));
                const added = await f.insert();
                assert.equal(
                    (await f.operations.executeRotation(plan.id, body, f.actor)).rotatedSpans,
                    1,
                );
                const actual = await f.traces.span(span.id, f.run.id);
                assert.equal(actual.input.keyId, "new");
                assert.equal(actual.input.digest, span.input.digest);
                assert.equal((await f.traces.span(added.id, f.run.id)).input.keyId, "old");
                assert.deepEqual(
                    f.codec.decode(actual.input, `${f.user.tenantId}:${f.run.id}:${span.id}:input`),
                    { prompt: "technical body" },
                );
            } finally {
                await f.close();
            }
        },
    );
}

test("archive cursor pages contain ten records without duplicates or omissions", async () => {
    const f = await fixture();
    try {
        await f.insert();
        for (let index = 0; index < 12; index++) {
            await f.operations.createArchive(
                { runId: f.run.id, requestId: randomUUID(), includeContent: false },
                f.actor,
            );
        }
        const first = await f.operations.archives(new URLSearchParams(), f.actor);
        assert.equal(first.items.length, 10);
        assert.equal(first.total, 12);
        assert.ok(first.nextCursor);
        const next = await f.operations.archives(
            new URLSearchParams({ cursor: first.nextCursor }),
            f.actor,
        );
        assert.equal(next.items.length, 2);
        assert.equal(next.total, 12);
        assert.equal(next.nextCursor, undefined);
        assert.equal(new Set([...first.items, ...next.items].map((row) => row.id)).size, 12);
    } finally {
        await f.close();
    }
});

test("archive verification preserves full Run metadata and rejects a mismatched payload checksum", async () => {
    const f = await fixture();
    try {
        await f.insert();
        const archive = await f.operations.createArchive(
            { runId: f.run.id, requestId: randomUUID(), includeContent: true },
            f.actor,
        );
        const document = await f.operations.archiveDocument(archive.id, f.actor);
        assert.equal(document.payload.run.sessionId, f.session.id);
        const binding = `${f.user.tenantId}:archive:${archive.id}`;
        const file = await f.files.read(archive.id);
        const changed = f.codec.decode(file.envelope, binding);
        changed.payload.run.sessionId = randomUUID();
        // Keep the original export checksum while updating the envelope and file
        // metadata, so this specifically exercises the inner document integrity check.
        const envelope = f.codec.sealDocument(changed, binding);
        const row = await f.repository.archive(archive.id, f.user.tenantId);
        row.digest = envelope.digest;
        row.fileHash = await f.files.write(archive.id, envelope);
        await f.repository.saveArchive(row);
        await assert.rejects(f.operations.archiveDocument(archive.id, f.actor), {
            code: "ARCHIVE_CHANGED",
        });
    } finally {
        await f.close();
    }
});

test("archive recovery reconciles a ciphertext file after a failed ready-state write", async () => {
    const f = await fixture();
    try {
        await f.insert();
        const save = f.repository.saveArchive.bind(f.repository);
        let fail = true;
        f.repository.saveArchive = async (row) => {
            if (row.status === "ready" && fail) {
                fail = false;
                throw new Error("metadata unavailable");
            }
            return save(row);
        };
        const request = { runId: f.run.id, requestId: randomUUID(), includeContent: true };
        await assert.rejects(f.operations.createArchive(request, f.actor), {
            code: "ARCHIVE_FAILED",
        });
        const archive = await f.operations.createArchive(request, f.actor);
        assert.equal(archive.status, "ready");
        assert.equal((await f.operations.archives(new URLSearchParams(), f.actor)).items.length, 1);
        assert.equal(
            (await f.operations.archiveDocument(archive.id, f.actor)).payload.run.id,
            f.run.id,
        );
    } finally {
        await f.close();
    }
});

test("archive key rotation can reconcile a file changed before a metadata commit failure", async () => {
    const f = await fixture();
    try {
        await f.insert();
        const previousOperations = new TraceOperationsService(
            f.repository,
            f.traces,
            f.service,
            f.files,
            f.oldCodec,
            f.config,
            f.store,
            f.now,
        );
        const archive = await previousOperations.createArchive(
            { runId: f.run.id, requestId: randomUUID(), includeContent: true },
            f.actor,
        );
        assert.equal(archive.keyId, "old");
        // The new process retains old keys, exactly as a deployment-managed keyring does.
        const source = await f.files.read(archive.id);
        const currentKeyCodec = f.codec;
        const row = await f.repository.archive(archive.id, f.user.tenantId);
        const rewritten = currentKeyCodec.reencrypt(
            source.envelope,
            `${f.user.tenantId}:archive:${archive.id}`,
        );
        await f.files.write(archive.id, rewritten);
        await assert.rejects(f.operations.archiveDocument(archive.id, f.actor), {
            code: "ARCHIVE_CHANGED",
        });
        assert.equal((await f.operations.rotateArchive(archive.id, f.actor)).keyId, "new");
        assert.equal(
            (await f.operations.archiveDocument(archive.id, f.actor)).payload.run.id,
            row.runId,
        );
    } finally {
        await f.close();
    }
});

test("key inventory gates retirement globally and unversioned references fail closed", async () => {
    const f = await fixture();
    try {
        const span = await f.insert();
        const missing = { ...span, input: { ...span.input } };
        delete missing.input.keyId;
        await f.traces.put(missing);
        const inventory = await f.operations.keyInventory(f.actor);
        assert.ok(inventory.unknownReferences > 0);
        assert.equal(inventory.keys.find((k) => k.id === "old").canRetire, false);
        const plan = await f.operations.prepareRotation(f.actor);
        await assert.rejects(
            f.operations.executeRotation(
                plan.id,
                { confirmationDigest: plan.confirmationDigest },
                f.actor,
            ),
            { code: "TRACE_KEYS_UNAVAILABLE" },
        );
        assert.equal((await f.traces.span(span.id, f.run.id)).output.keyId, "old");
        await assert.rejects(f.operations.keyInventory(f.user), { code: "FORBIDDEN" });
        assert.equal(
            spanFingerprint(span),
            spanFingerprint(Object.fromEntries(Object.entries(span).reverse())),
        );
    } finally {
        await f.close();
    }
});

test("persistence incidents are durable and evaluator failure remains visible without unhandled promises", async () => {
    const f = await fixture();
    try {
        await f.operations.persistenceFailure(f.user.tenantId);
        await f.operations.persistenceFailure(f.user.tenantId);
        assert.equal((await f.operations.alerts(f.actor)).items.length, 1);
        const metrics = f.repository.metrics.bind(f.repository);
        f.repository.metrics = async () => {
            throw new Error("database unavailable");
        };
        await f.operations.evaluate();
        assert.equal((await f.operations.policy(f.actor)).evaluation.healthy, false);
        f.repository.metrics = metrics;
        await f.operations.evaluate();
        assert.equal((await f.operations.policy(f.actor)).evaluation.healthy, true);
    } finally {
        await f.close();
    }
});

test("a key cannot retire while another tenant still has live references", async () => {
    const f = await fixture();
    try {
        await f.insert();
        const plan = await f.operations.prepareRotation(f.actor);
        await f.operations.executeRotation(
            plan.id,
            { confirmationDigest: plan.confirmationDigest },
            f.actor,
        );
        assert.equal(
            (await f.operations.keyInventory(f.actor)).keys.find((k) => k.id === "old").canRetire,
            true,
        );
        const other = { ...f.user, id: randomUUID(), tenantId: randomUUID() },
            session = await f.store.createSession(other, "standalone"),
            snapshot = randomUUID();
        await f.store.saveSnapshot({
            id: snapshot,
            version: 1,
            ownerId: other.id,
            tenantId: other.tenantId,
            mode: "standalone",
            capturedAt: new Date(initial).toISOString(),
            context: {
                user: { id: other.id, displayName: other.displayName },
                permissions: { scopes: [] },
            },
        });
        const { run } = await f.store.createRun({
            principal: other,
            sessionId: session.id,
            message: "other tenant",
            contextSnapshotId: snapshot,
            clientRequestId: randomUUID(),
        });
        await f.service.begin(run);
        await f.store.finishRun(run.id, "completed", {});
        const id = randomUUID();
        await f.traces.put({
            id,
            runId: run.id,
            kind: "model",
            name: "other",
            status: "completed",
            startedAt: new Date(initial - 100).toISOString(),
            finishedAt: new Date(initial).toISOString(),
            input: f.oldCodec.capture(
                { value: "other tenant" },
                `${other.tenantId}:${run.id}:${id}:input`,
            ),
        });
        const inventory = await f.operations.keyInventory(f.actor),
            old = inventory.keys.find((k) => k.id === "old");
        assert.equal(old.livePayloads, 0);
        assert.equal(old.canRetire, false);
        assert.equal(
            (await f.operations.metrics(new URLSearchParams(), f.actor)).groups.reduce(
                (n, g) => n + g.calls,
                0,
            ),
            1,
        );
    } finally {
        await f.close();
    }
});

test("keyring file parsing, path boundaries and HTTP permissions reject unsafe inputs", async () => {
    const f = await fixture();
    try {
        const keyfile = join(f.root, "keys-test.json");
        await writeFile(
            keyfile,
            JSON.stringify({ activeKeyId: "k1", keys: { k1: randomBytes(32).toString("hex") } }),
        );
        assert.equal(readTraceKeyring({ RUN_TRACE_KEYRING_FILE: keyfile }).activeKeyId, "k1");
        assert.throws(() => operationsConfigSchema.parse({ archiveRoot: f.root, evaluationMs: 1 }));
        await assert.rejects(f.files.read("../escape"));
        const identity = {
            authenticate: async (auth) => {
                if (auth === "Bearer actor") return f.actor;
                if (auth === "Bearer admin") return f.admin;
                if (auth === "Bearer user") return f.user;
                throw new ServiceError("UNAUTHENTICATED", "denied", 401);
            },
        };
        const handler = createApiHandler({ identity, traceOperations: f.operations, service: {} });
        assert.equal(
            (await handler(new Request("http://local/api/v1/trace-operations/keys"))).status,
            401,
        );
        assert.equal(
            (
                await handler(
                    new Request("http://local/api/v1/trace-operations/keys", {
                        headers: { authorization: "Bearer admin" },
                    }),
                )
            ).status,
            200,
        );
        assert.equal(
            (
                await handler(
                    new Request("http://local/api/v1/trace-operations/keys", {
                        headers: { authorization: "Bearer user" },
                    }),
                )
            ).status,
            403,
        );
        const response = await handler(
            new Request("http://local/api/v1/trace-operations/metrics", {
                headers: { authorization: "Bearer actor" },
            }),
        );
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
    } finally {
        await f.close();
    }
});
