/** 验证 session-pagination 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import {
    InMemoryAgentStore,
    createPostgresStorage,
    createApiHandler,
    ServiceError,
} from "../../apps/agent-server/dist/index.js";
import { mergeSessionItems } from "../../packages/assistant-ui/dist/chat/sessions/session-items.js";
import {
    AssistantApiTransport,
    AgUiChatAgentPort,
} from "../../packages/assistant-transport/dist/index.js";

/** 提供主体。 */
const principal = () => ({
    id: randomUUID(),
    tenantId: randomUUID(),
    displayName: "Pagination fixture",
    permissionScopes: [],
    authorizedObjectIds: [],
});
for (const backend of ["memory", "postgres"]) {
    test(
        `${backend}: active session pages load 20 then 10 without duplicates under inserts/deletes`,
        {
            skip: backend === "postgres" && !process.env.TEST_DATABASE_URL,
        },
        async (t) => {
            const url = process.env.TEST_DATABASE_URL;
            if (backend === "postgres")
                assert.ok(new URL(url).pathname.endsWith("_test"), "Use a dedicated test database");
            const storage =
                backend === "postgres" ? await createPostgresStorage(url, "page-test@1") : null;
            const store = storage?.store ?? new InMemoryAgentStore();
            const owner = principal();
            t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
            try {
                for (let i = 0; i < 45; i++)
                    await store.createSession(owner, "standalone", `Session ${i}`);
                const archived = await store.createSession(owner, "standalone", "Archived");
                await store.patchSession(archived.id, owner, { archived: true });
                const deleted = await store.createSession(owner, "standalone", "Deleted");
                await store.deleteSession(deleted.id, owner);
                await store.createSession(
                    { ...owner, id: randomUUID() },
                    "standalone",
                    "Other owner",
                );
                await store.createSession(
                    { ...owner, tenantId: randomUUID() },
                    "standalone",
                    "Other tenant",
                );
                const initialIds = (await store.listSessions(owner))
                    .filter((item) => item.status === "active")
                    .map((item) => item.id);
                const first = await store.listSessionPage(owner);
                assert.equal(first.items.length, 20);
                assert.equal(first.hasMore, true);
                const seen = first.items.map((item) => item.id);
                assert.deepEqual(seen, initialIds.slice(0, 20));
                t.mock.timers.tick(1000);
                await store.createSession(owner, "standalone", "New after first page");
                await store.deleteSession(first.items.at(-1).id, owner);
                let cursor = first.nextCursor;
                const lengths = [];
                while (cursor) {
                    const page = await store.listSessionPage(owner, { limit: 10, before: cursor });
                    lengths.push(page.items.length);
                    assert.ok(
                        page.items.every(
                            (item) =>
                                item.ownerId === owner.id &&
                                item.tenantId === owner.tenantId &&
                                item.status === "active",
                        ),
                    );
                    seen.push(...page.items.map((item) => item.id));
                    cursor = page.nextCursor;
                }
                assert.deepEqual(lengths, [10, 10, 5]);
                assert.equal(new Set(seen).size, 45);
                assert.deepEqual(seen, initialIds);
                assert.deepEqual(
                    (await store.listSessionPage({ ...owner, id: randomUUID() })).items,
                    [],
                );
                for (const options of [
                    { limit: 0 },
                    { limit: 21 },
                    { limit: 1.5 },
                    { before: "broken" },
                ])
                    await assert.rejects(
                        async () => store.listSessionPage(owner, options),
                        (error) => error.code === "INVALID_SESSION_PAGE",
                    );
            } finally {
                await storage?.close();
            }
        },
    );
}

test("sidebar page HTTP endpoint enforces authentication and bounded parameters", async () => {
    const owner = principal();
    const store = new InMemoryAgentStore();
    const snapshotId = randomUUID();
    await store.saveSnapshot({
        id: snapshotId,
        version: 1,
        ownerId: owner.id,
        tenantId: owner.tenantId,
        mode: "standalone",
        capturedAt: new Date().toISOString(),
        context: {
            user: { id: owner.id, displayName: owner.displayName },
            permissions: { scopes: [] },
        },
    });
    for (let i = 0; i < 32; i++) {
        const session = await store.createSession(owner, "standalone", `Session ${i}`);
        await store.createRun({
            principal: owner,
            sessionId: session.id,
            message: "Question",
            contextSnapshotId: snapshotId,
            clientRequestId: randomUUID(),
        });
    }
    const draft = await store.createSession(owner, "standalone", "Draft");
    const handler = createApiHandler({
        service: { store },
        identity: {
            authenticate: async (authorization) => {
                if (authorization !== "Bearer viewer")
                    throw new ServiceError("UNAUTHENTICATED", "Authentication required.", 401);
                return owner;
            },
        },
    });

    /** 请求当前状态。 */
    const request = (query, authenticated = true) =>
        handler(
            new Request(`http://localhost/api/v1/sessions/page${query}`, {
                headers: authenticated ? { authorization: "Bearer viewer" } : {},
            }),
        );
    assert.equal((await request("", false)).status, 401);
    const first = await (await request("")).json();
    assert.equal(first.items.length, 20);
    assert.ok(first.items.every((item) => item.id !== draft.id));
    const second = await (await request(`?limit=10&before=${first.nextCursor}`)).json();
    assert.equal(second.items.length, 10);
    assert.equal(
        first.items.some((item) => second.items.some((other) => other.id === item.id)),
        false,
    );
    for (const query of ["?limit=999", "?limit=bad", "?before=broken", "?ownerId=other"])
        assert.equal((await request(query)).status, 400);
});

for (const backend of ["memory", "postgres"]) {
    test(
        `${backend}: message history keeps Run groups intact and returns earlier pages without duplicates`,
        {
            skip: backend === "postgres" && !process.env.TEST_DATABASE_URL,
        },
        async (t) => {
            const owner = principal();
            const database = process.env.TEST_DATABASE_URL;
            if (backend === "postgres") assert.ok(new URL(database).pathname.endsWith("_test"));
            const storage =
                backend === "postgres"
                    ? await createPostgresStorage(database, "page-test@1")
                    : null;
            t.after(() => storage?.close());
            const store = storage?.store ?? new InMemoryAgentStore();
            const session = await store.createSession(owner, "standalone", "History");
            const snapshotId = randomUUID();
            t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
            await store.saveSnapshot({
                id: snapshotId,
                version: 1,
                ownerId: owner.id,
                tenantId: owner.tenantId,
                mode: "standalone",
                capturedAt: new Date().toISOString(),
                context: {
                    user: { id: owner.id, displayName: owner.displayName },
                    permissions: { scopes: [] },
                },
            });
            for (let index = 0; index < 23; index++) {
                t.mock.timers.tick(1);
                const { run } = await store.createRun({
                    principal: owner,
                    sessionId: session.id,
                    message: `Question ${index}`,
                    contextSnapshotId: snapshotId,
                    clientRequestId: randomUUID(),
                });
                await store.finishRun(run.id, "completed", {});
            }
            const handler = createApiHandler({
                service: { store },
                identity: {
                    authenticate: async (authorization) =>
                        authorization === "Bearer viewer" ? owner : { ...owner, id: randomUUID() },
                },
            });
            const draft = await store.createSession(owner, "standalone", "Draft");
            for (const path of ["sessions", "sessions/page?limit=1"]) {
                const response = await handler(
                    new Request(`http://localhost/api/v1/${path}`, {
                        headers: { authorization: "Bearer viewer" },
                    }),
                );
                assert.equal(response.status, 200);
                assert.deepEqual(
                    (await response.json()).items.map((item) => item.id),
                    [session.id],
                );
            }
            assert.equal((await store.requireSession(draft.id, owner)).id, draft.id);
            const url = `http://localhost/api/v1/sessions/${session.id}/messages`;
            const request = (query, auth = "viewer") =>
                handler(new Request(url + query, { headers: { authorization: `Bearer ${auth}` } }));

            const full = await (await request("")).json();
            const first = await (await request("?limit=20")).json();
            assert.equal(first.items.length, 40);
            assert.ok(first.nextCursor);
            assert.deepEqual(first.items, full.items.slice(-40));
            t.mock.timers.tick(1000);
            await store.createRun({
                principal: owner,
                sessionId: session.id,
                message: "New after the cursor was issued",
                contextSnapshotId: snapshotId,
                clientRequestId: randomUUID(),
            });
            const older = await (await request(`?before=${first.nextCursor}`)).json();
            assert.equal(older.nextCursor, undefined);
            assert.deepEqual(older.items, full.items.slice(0, 6));
            assert.equal((await request("?limit=21")).status, 400);
            assert.equal((await request("?limit=20", "other")).status, 404);
        },
    );
}

test("transport and AG-UI port forward 20/10 and the opaque cursor", async () => {
    const urls = [];
    const api = new AssistantApiTransport({
        apiBaseUrl: "https://fixture.invalid/api/v1",
        getAccessCredential: () => "viewer",
        fetchImpl: async (url) => {
            urls.push(String(url));
            return Response.json({ items: [], hasMore: false });
        },
    });
    const port = new AgUiChatAgentPort(api);
    await port.listSessionPage({ limit: 20 });
    await port.listSessionPage({ limit: 10, before: "opaque_cursor" });
    assert.deepEqual(urls, [
        "https://fixture.invalid/api/v1/sessions/page?limit=20",
        "https://fixture.invalid/api/v1/sessions/page?limit=10&before=opaque_cursor",
    ]);
});

test("page merge preserves loaded older selections, local renames and deletes without duplicates", () => {
    /** 提供make。 */
    const make = (id, createdAt, title = id) => ({
        id,
        title,
        createdAt,
        status: "active",
        mode: "standalone",
    });
    const current = [
        make("b", "2026-11-01T00:00:00Z", "Renamed"),
        make("a", "2026-10-30T00:00:00Z"),
    ];
    const next = [
        make("b", current[0].createdAt, "Stale"),
        make("c", "2026-10-29T00:00:00Z"),
        make("deleted", "2026-10-28T00:00:00Z"),
    ];
    const result = mergeSessionItems(current, next, false, new Set(["deleted"]));
    assert.deepEqual(
        result.map((item) => item.id),
        ["b", "a", "c"],
    );
    assert.equal(result[0].title, "Renamed");
    const refreshed = mergeSessionItems(
        result,
        [make("d", "2026-11-02T00:00:00Z")],
        true,
        new Set(),
    );
    assert.deepEqual(
        refreshed.map((item) => item.id),
        ["d", "b", "a", "c"],
    );
});
