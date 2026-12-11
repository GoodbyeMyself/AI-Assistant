/** 专用 PostgreSQL 验证用户记忆、历史及后台学习边界。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { AIMessageChunk } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { FakeStreamingChatModel } from "@langchain/core/utils/testing";
import test from "node:test";
import {
    AgentRunner,
    createAgentApplication,
    createApiHandler,
    createPostgresStorage,
    ServiceError,
} from "../../apps/agent-server/dist/index.js";
import {
    MemoryService,
    historyCommand,
} from "../../apps/agent-server/dist/modules/memory/service.js";
import { MemoryWorker } from "../../apps/agent-server/dist/modules/memory/worker.js";
import { handleMemoryRoutes } from "../../apps/agent-server/dist/http/memory-routes.js";

const database = process.env.TEST_DATABASE_URL;
if (!database || !new URL(database).pathname.endsWith("_test"))
    throw new Error("Memory tests require a dedicated PostgreSQL database ending in _test.");

function principal(tenantId = randomUUID(), permissionScopes = []) {
    return {
        id: randomUUID(),
        tenantId,
        displayName: "Memory fixture",
        permissionScopes,
        authorizedObjectIds: [],
        authorizationRef: "tests",
    };
}

async function createRun(store, owner, sessionId, content) {
    const id = randomUUID();
    await store.saveSnapshot({
        id,
        version: 1,
        ownerId: owner.id,
        tenantId: owner.tenantId,
        mode: "standalone",
        capturedAt: new Date().toISOString(),
        context: { user: { id: owner.id }, permissions: { scopes: [] } },
    });
    const { run } = await store.createRun({
        principal: owner,
        sessionId,
        contextSnapshotId: id,
        message: content,
        clientRequestId: randomUUID(),
    });
    return run;
}

async function completed(store, owner, sessionId, content, learn) {
    const run = await createRun(store, owner, sessionId, content);
    await store.setRunStatus(run.id, "running");
    await store.finishRun(run.id, "completed", { partial: false }, undefined, learn);
    return run;
}

async function ready(pool, sessionId) {
    await pool.query("UPDATE assistant.memory_tasks SET ready_at=now() WHERE session_id=$1", [
        sessionId,
    ]);
    await pool.query(
        "UPDATE assistant.sessions SET updated_at=now()-interval '6 minutes' WHERE id=$1",
        [sessionId],
    );
}

test("explicit history intent leaves current business questions alone", () => {
    assert.equal(historyCommand("/history 库存"), "库存");
    assert.equal(historyCommand("找一下我以前问过的库存问题"), "库存");
    assert.equal(historyCommand("查一下当前库存"), undefined);
});

test("memory settings, history, batching, semantic fallback and source deletion", async (t) => {
    const storage = await createPostgresStorage(database, "test@1");
    t.after(() => storage.close());
    const { store } = storage;
    const user = principal();
    const admin = principal(user.tenantId, ["platform:admin"]);
    const outsider = principal();
    const vectors = {
        version: "stub-model",
        async embed(text) {
            return text.includes("简报") || text.includes("周报") ? [1, 0] : [0, 1];
        },
    };
    const memory = new MemoryService(store.pool, vectors);
    await memory.initialize();
    assert.deepEqual(await memory.settings(user), { learning: true, recall: true });

    const old = await store.createSession(user, "standalone", "历史");
    const privateText = "库存 盘点怎么做？";
    const oldRun = await completed(store, user, old.id, privateText, false);
    await store.patchSession(old.id, user, { archived: true });
    const other = await store.createSession(outsider, "standalone", "外租户");
    await completed(store, outsider, other.id, privateText, false);
    const result = await memory.search(user, new URLSearchParams({ q: "库存 盘点" }));
    assert.equal(result.items.length, 1);
    const match = result.items[0];
    assert.equal(match.sessionId, old.id);
    assert.equal((await memory.source(user, match.messageId)).content, privateText);
    await assert.rejects(memory.source(admin, match.messageId), { status: 404 });
    await assert.rejects(memory.source(outsider, match.messageId), { status: 404 });
    // 制造同一 Run 中超过一页的本人历史，核对搜索游标不会跳过或重复。
    await store.pool.query(
        `INSERT INTO assistant.messages(id,session_id,run_id,record)
         SELECT gen_random_uuid(),$1,$2,jsonb_build_object('role','user','content','关键词分页 ' || n)
         FROM generate_series(1,21) n`,
        [old.id, oldRun.id],
    );
    const first = await memory.search(user, new URLSearchParams({ q: "关键词分页" }));
    const second = await memory.search(
        user,
        new URLSearchParams({ q: "关键词分页", cursor: first.nextCursor }),
    );
    assert.equal(first.items.length, 20);
    assert.equal(second.items.length, 1);
    assert.equal(
        new Set([...first.items, ...second.items].map(({ messageId }) => messageId)).size,
        21,
    );
    const url = new URL("https://example.test/api/v1/me/memories");
    const data = await handleMemoryRoutes(new Request(url), url, admin, memory);
    assert.deepEqual(await data.json(), []);
    const handler = createApiHandler({
        memory,
        identity: {
            async authenticate(authorization) {
                if (authorization === "Bearer fixture-admin") return admin;
                throw new ServiceError("UNAUTHORIZED", "Authentication required.", 401);
            },
        },
    });
    assert.equal((await handler(new Request(url))).status, 401);
    const adminResponse = await handler(
        new Request(url, { headers: { authorization: "Bearer fixture-admin" } }),
    );
    assert.equal(adminResponse.status, 200);
    assert.deepEqual(await adminResponse.json(), []);

    const current = await store.createSession(user, "standalone", "学习");
    const lookup = await createRun(store, user, current.id, "找一下我以前问过的库存问题");
    const runner = new AgentRunner(
        {
            stream() {
                assert.fail("Explicit history lookup must not call the model");
            },
        },
        store,
    );
    runner.memory = memory;
    runner.start(lookup, user);
    await runner.wait(lookup.id);
    const events = await store.listEvents(lookup.id, user);
    const card = events.find(({ type }) => type === "view.created");
    assert.deepEqual(card.data.data, { messageIds: [match.messageId] });
    assert.equal(events.at(-1).type, "run.completed");
    assert.equal(
        (
            await store.pool.query("SELECT 1 FROM assistant.memory_tasks WHERE run_id=$1", [
                lookup.id,
            ])
        ).rowCount,
        0,
    );
    const temporary = "这次用表格";
    const stable = "以后周报都用列表";
    await completed(store, user, current.id, temporary, true);
    await completed(store, user, current.id, stable, true);
    const calls = [];
    const worker = new MemoryWorker(memory, async (_job, prompt) => {
        calls.push(prompt);
        return JSON.stringify([
            {
                category: "expression",
                topic: "表格",
                content: temporary,
                source: 0,
                quote: temporary,
            },
            { category: "workflow", topic: "周报", content: stable, source: 1, quote: stable },
            {
                category: "project",
                topic: "无关项目",
                content: "越界推断",
                source: 1,
                quote: stable,
            },
        ]);
    });
    await worker.processPending();
    assert.equal(calls.length, 0);
    await ready(store.pool, current.id);
    await worker.processPending();
    assert.equal(calls.length, 1);
    assert.equal((await memory.list(user)).length, 1);
    const competing = await memory.save(user, {
        category: "workflow",
        topic: "审批",
        content: "走个人审批流程",
    });
    const mixed = await memory.recall(user, "简报");
    assert.match(mixed.split("\n")[0], /以后周报/);
    const keywordOnly = new MemoryService(store.pool);
    assert.match((await keywordOnly.recall(user, "简报")).split("\n")[0], /走个人审批流程/);
    await memory.remove(user, competing.id);
    const project = await memory.save(user, {
        category: "project",
        topic: "Atlas",
        content: "项目 Atlas 的工作说明",
    });
    assert.doesNotMatch(await memory.recall(user, "AtlasPlus 的安排？"), /工作说明/);
    assert.match(await memory.recall(user, "Atlas 下一步怎么安排？"), /工作说明/);
    await memory.remove(user, project.id);
    await assert.rejects(
        memory.save(user, {
            category: "workflow",
            topic: "联络方式",
            content: ["138", "0000", "0000"].join(""),
        }),
        { status: 400 },
    );
    assert.equal(await memory.recall(admin, "周报"), "");
    await memory.saveSettings(user, { learning: true, recall: false });
    assert.equal(await memory.recall(user, "周报"), "");
    await memory.saveSettings(user, { learning: true, recall: true });
    await store.deleteSession(current.id, user);
    assert.deepEqual(await memory.list(user), []);
    assert.equal(await memory.recall(user, "周报"), "");

    const manual = await memory.save(user, {
        category: "workflow",
        topic: "周报",
        content: "默认简短。",
    });
    await assert.rejects(memory.remove(admin, manual.id), { status: 404 });
    await memory.remove(user, manual.id);
    assert.deepEqual(await memory.list(user), []);
    await store.deleteSession(old.id, user);
    assert.deepEqual((await memory.search(user, new URLSearchParams({ q: "库存" }))).items, []);
    await assert.rejects(memory.source(user, match.messageId), { status: 404 });
});

test(
    "application learns, indexes, recalls and reports memory usage with a test HTTP endpoint",
    { timeout: 25000 },
    async (t) => {
        const owner = principal();
        const statement = "以后周报都用列表";
        const embedded = [];
        const capture = { recalls: 0 };
        const embedding = createServer(async (request, response) => {
            const chunks = [];
            for await (const chunk of request) chunks.push(chunk);
            const { input } = JSON.parse(Buffer.concat(chunks).toString());
            embedded.push(input);
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ data: [{ embedding: [1, 0] }] }));
        });
        await new Promise((resolve) => embedding.listen(0, "127.0.0.1", resolve));
        t.after(() => new Promise((resolve) => embedding.close(resolve)));

        class MemoryFixtureModel extends FakeStreamingChatModel {
            bindTools() {
                return this;
            }

            invocationParams() {
                return { max_tokens: 1024 };
            }

            reply(messages) {
                const saving = messages.some(({ content }) =>
                    String(content).startsWith("从下面用户原话"),
                );
                const recalled = messages.some(
                    ({ additional_kwargs }) => additional_kwargs.source === "user-memory",
                );
                if (recalled) capture.recalls++;
                const content = saving
                    ? JSON.stringify([
                          {
                              category: "workflow",
                              topic: "周报",
                              content: statement,
                              source: 0,
                              quote: statement,
                          },
                      ])
                    : "已收到。";
                return new AIMessageChunk({
                    content,
                    usage_metadata: { input_tokens: 12, output_tokens: 8, total_tokens: 20 },
                });
            }

            async _generate(messages) {
                const message = this.reply(messages);
                return { generations: [{ message, text: message.text }] };
            }

            async *_streamResponseChunks(messages) {
                const message = this.reply(messages);
                yield new ChatGenerationChunk({ message, text: message.text });
            }
        }

        const application = await createAgentApplication({
            databaseUrl: database,
            identity: {
                async authenticate() {
                    return owner;
                },
            },
            memoryEnvironment: {
                MEMORY_EMBEDDING_URL: `http://127.0.0.1:${embedding.address().port}/v1/embeddings`,
                MEMORY_EMBEDDING_MODEL: "test-embedding",
            },
            model: new MemoryFixtureModel({ responses: [] }),
            modelConfig: { id: "test-memory", provider: "test", model: "fixture", version: "1" },
        });
        try {
            const endpoint = "http://memory.test/api/v1/me/memories";
            const runIn = async (sessionId, message) => {
                const contextSnapshotId = randomUUID();
                await application.store.saveSnapshot({
                    id: contextSnapshotId,
                    version: 1,
                    ownerId: owner.id,
                    tenantId: owner.tenantId,
                    mode: "standalone",
                    capturedAt: new Date().toISOString(),
                    context: { user: { id: owner.id }, permissions: { scopes: [] } },
                });
                const run = await application.service.createRun(
                    sessionId,
                    { message, contextSnapshotId, clientRequestId: randomUUID() },
                    owner,
                );
                await application.runner.wait(run.id);
                assert.equal(
                    (await application.store.requireRun(run.id, owner)).status,
                    "completed",
                );
                return run;
            };
            const original = await application.service.createSession({ mode: "standalone" }, owner);
            const recorded = await runIn(original.id, statement);
            await ready(application.store.pool, original.id);
            let indexed = false;
            for (let attempt = 0; !indexed && attempt < 80; attempt++) {
                await delay(100);
                const result = await application.store.pool.query(
                    "SELECT 1 FROM assistant.user_memories WHERE tenant_id=$1 AND owner_id=$2 AND vector IS NOT NULL",
                    [owner.tenantId, owner.id],
                );
                indexed = result.rowCount === 1;
            }
            assert.ok(indexed);
            assert.deepEqual(embedded, [`周报\n${statement}`]);
            const entries = await (await application.handler(new Request(endpoint))).json();
            assert.equal(entries.length, 1);
            assert.equal(entries[0].sourceSessionId, original.id);
            const usage = await application.usage.report({ source: "memory" }, owner);
            assert.equal(usage.totals.calls, 1);
            assert.equal(usage.details[0].runId, recorded.id);

            const another = await application.service.createSession({ mode: "standalone" }, owner);
            await runIn(another.id, "简报");
            assert.equal(capture.recalls, 1);
            assert.ok(embedded.includes("简报"));
            const response = await application.handler(
                new Request(`${endpoint}/${entries[0].id}`, { method: "DELETE" }),
            );
            assert.equal(response.status, 204);
            await runIn(another.id, "简报");
            assert.equal(capture.recalls, 1);
            await application.store.deleteSession(another.id, owner);
            await application.store.deleteSession(original.id, owner);
        } finally {
            await application.dispose();
        }
    },
);

test("pausing while a learner is running prevents an obsolete write", async (t) => {
    const storage = await createPostgresStorage(database, "test@1");
    t.after(() => storage.close());
    const { store } = storage;
    const user = principal();
    const memory = new MemoryService(store.pool);
    await memory.initialize();
    const source = await store.createSession(user, "standalone", "暂停");
    const statement = "以后优先列清单";
    await completed(store, user, source.id, statement, true);
    await ready(store.pool, source.id);
    const worker = new MemoryWorker(memory, async () => {
        await memory.saveSettings(user, { learning: false, recall: true });
        await memory.saveSettings(user, { learning: true, recall: true });
        return JSON.stringify([
            {
                category: "workflow",
                topic: "清单",
                content: statement,
                source: 0,
                quote: statement,
            },
        ]);
    });
    await worker.processPending();
    assert.deepEqual(await memory.list(user), []);
});
