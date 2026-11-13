/** 用专用数据库与显式 HTTP 替身验证审计归属、隔离、离线查询和来源重试。 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import pg from "../../apps/agent-server/node_modules/pg/lib/index.js";
import { ProtectionAudit } from "../../apps/agent-server/dist/modules/mcp/protection-audit.js";

import { POSTGRES_SCHEMA_V1 } from "../../apps/agent-server/dist/modules/session/persistence/postgres-schema.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

test("audit discovers a managed connection using its management credential", async (t) => {
    const instanceId = randomUUID();
    const token = "m".repeat(32);
    const remote = createServer((request, response) => {
        assert.equal(request.url, "/internal/platform-audit/events/query");
        assert.equal(request.headers.authorization, `Bearer ${token}`);
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ sourceInstanceId: instanceId }));
    });
    await new Promise((resolve) => remote.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => remote.close(resolve)));
    const host = `127.0.0.1:${remote.address().port}`;
    const server = {
        serverId: "managed-mcp",
        endpoint: `http://${host}/mcp`,
        allowedHosts: [host],
        localDemoHttp: true,
        enabled: true,
        authentication: "current-user",
        approvals: [{}],
    };
    const audit = new ProtectionAudit(
        {},
        () => [{ server, fingerprint: "binding" }],
        {},
        async (id, fingerprint) => {
            assert.equal(id, server.serverId);
            assert.equal(fingerprint, "binding");
            return token;
        },
    );
    await audit.discoverSources();
    assert.equal(audit.sources[0]?.instanceId, instanceId);
    server.enabled = false;
    await audit.discoverSources();
    assert.deepEqual(audit.sources, []);
});

test(
    "audit imports only correlated events and queries local history by tenant",
    {
        skip: !databaseUrl,
    },
    async (t) => {
        assert.ok(new URL(databaseUrl).pathname.endsWith("_test"));
        const pool = new pg.Pool({ connectionString: databaseUrl });
        t.after(() => pool.end());
        await pool.query(POSTGRES_SCHEMA_V1);

        const tenant = randomUUID();
        const sourceId = randomUUID();
        const token = "s".repeat(64);
        const events = [];
        let unavailable = false;
        const remote = createServer(async (req, res) => {
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            assert.equal(req.url, "/internal/platform-audit/events/query");
            assert.equal(req.headers.authorization, `Bearer ${token}`);
            if (unavailable) {
                res.writeHead(503).end();
                return;
            }
            const { afterSequence, limit } = JSON.parse(Buffer.concat(chunks).toString());
            const pending = events.filter((event) => event.sequence > afterSequence);
            const page = pending.slice(0, Math.min(limit, 2));
            const remaining = pending.slice(page.length);
            res.setHeader("content-type", "application/json");
            res.end(
                JSON.stringify({
                    sourceInstanceId: sourceId,
                    events: page,
                    nextSequence: page.at(-1)?.sequence ?? afterSequence,
                    backlog: {
                        count: remaining.length,
                        oldestAt: remaining[0]?.occurredAt ?? null,
                    },
                }),
            );
        });
        await new Promise((resolve) => remote.listen(0, "127.0.0.1", resolve));
        t.after(() => {
            if (remote.listening) return new Promise((resolve) => remote.close(resolve));
        });
        const host = `127.0.0.1:${remote.address().port}`;
        const server = {
            serverId: "audit-test",
            endpoint: `http://${host}/mcp`,
            allowedHosts: [host],
            localDemoHttp: true,
            enabled: true,
            approvals: [{ toolName: "read_test" }],
        };
        let targets = [{ server, fingerprint: "test-target" }];
        const audit = new ProtectionAudit(pool, () => targets, {
            MCP_AUDIT_TEST_TOKEN: token,
            MCP_AUDIT_SOURCES: JSON.stringify([
                {
                    serverId: server.serverId,
                    endpoint: server.endpoint,
                    instanceId: sourceId,
                    credentialEnv: "MCP_AUDIT_TEST_TOKEN",
                },
            ]),
        });
        await audit.initialize();
        // 关闭定时器，由测试驱动实际同步，避免依赖墙钟。
        await audit.close();
        try {
            const { callRef } = await audit.dispatch(server, {
                principalId: randomUUID(),
                tenantId: tenant,
                toolName: "read_test",
            });
            const sample = {
                version: 1,
                sourceInstanceId: sourceId,
                occurredAt: new Date().toISOString(),
                toolName: "read_test",
                status: "processed",
                policyDigest: "a".repeat(64),
                removedCount: 1,
                maskedCount: 0,
                snapshotStatus: "present",
                policySnapshot: {
                    version: "1",
                    rules: [{ target: "name", action: "mask", description: "Mask the field" }],
                },
            };
            events.push(
                { ...sample, eventId: randomUUID(), sequence: 1, callRef },
                { ...sample, eventId: randomUUID(), sequence: 2, callRef: randomUUID() },
                { ...sample, eventId: randomUUID(), sequence: 3, callRef },
            );
            await audit.sync();
            const firstSource = (await audit.listSources(tenant))[0];
            assert.equal(firstSource.pendingCount, 1);
            assert.equal(firstSource.oldestPendingAt, sample.occurredAt);
            await audit.sync();
            const caughtUp = (await audit.listSources(tenant))[0];
            assert.equal(caughtUp.pendingCount, 0);
            assert.equal(caughtUp.oldestPendingAt, undefined);
            const quarantined = await pool.query(
                "SELECT reason FROM assistant.mcp_audit_event_quarantine WHERE source_id=$1",
                [sourceId],
            );
            assert.deepEqual(quarantined.rows, [{ reason: "UNLINKED_DISPATCH" }]);

            assert.equal((await audit.listSources(tenant))[0].status, "ready");
            server.enabled = false;
            assert.equal((await audit.listSources(tenant))[0].status, "disabled");
            await assert.rejects(audit.retrySource(server.serverId, { tenantId: tenant }), {
                code: "AUDIT_SOURCE_UNAVAILABLE",
            });
            server.enabled = true;

            // 仅测试中补造精确派发，验证重采必须沿用原事件摘要和租户归属。
            await pool.query(
                `INSERT INTO assistant.mcp_audit_dispatches
                (call_ref,tenant_id,owner_id,server_id,source_id,endpoint,target_version,tool_name)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
                [
                    events[1].callRef,
                    tenant,
                    "test-owner",
                    server.serverId,
                    sourceId,
                    server.endpoint,
                    "test-target",
                    sample.toolName,
                ],
            );
            await assert.rejects(
                audit.retrySource(
                    server.serverId,
                    { id: "test-owner", tenantId: tenant },
                    { endpoint: "https://example.org" },
                ),
                { code: "INVALID_AUDIT_RETRY" },
            );
            assert.deepEqual(
                await audit.retrySource(
                    server.serverId,
                    { id: "test-owner", tenantId: tenant },
                    { eventId: events[1].eventId },
                ),
                { accepted: true },
            );
            assert.equal((await audit.query({}, tenant)).items.length, 3);
            assert.equal(
                (
                    await pool.query(
                        "SELECT count(*)::int AS count FROM assistant.mcp_audit_event_quarantine WHERE source_id=$1",
                        [sourceId],
                    )
                ).rows[0].count,
                0,
            );

            // 远端短暂不可用时历史仍可查询，恢复后从同一个游标补采。
            events.push({ ...sample, eventId: randomUUID(), sequence: 4, callRef });
            unavailable = true;
            await assert.rejects(
                audit.syncSource(
                    {
                        instanceId: sourceId,
                        serverId: server.serverId,
                        endpoint: server.endpoint,
                        credentialEnv: "MCP_AUDIT_TEST_TOKEN",
                    },
                    server,
                    "test-target",
                ),
                /audit unavailable/,
            );
            assert.equal((await audit.query({}, tenant)).items.length, 3);
            unavailable = false;
            await audit.sync();
            await audit.sync();
            assert.equal((await audit.query({}, tenant)).items.length, 4);

            // 重复标识发生冲突时，本批新增事件和游标都必须回滚。
            const uncommitted = { ...sample, eventId: randomUUID(), sequence: 5, callRef };
            events.push(uncommitted, { ...events[0], sequence: 6, removedCount: 9 });
            await audit.sync();
            const state = await pool.query(
                "SELECT cursor, last_error FROM assistant.mcp_audit_sync_state WHERE source_id=$1",
                [sourceId],
            );
            assert.equal(Number(state.rows[0].cursor), 4);
            assert.equal(state.rows[0].last_error, "AUDIT_SYNC_FAILED");

            await new Promise((resolve) => remote.close(resolve));
            const first = await audit.query({ limit: 1 }, tenant);
            assert.equal(first.items.length, 1);
            assert.equal(first.total, 4);
            assert.deepEqual(first.items[0].policySnapshot, sample.policySnapshot);
            assert.equal(
                first.items[0].id,
                events
                    .slice(0, 4)
                    .map((event) => event.eventId)
                    .sort()
                    .at(-1),
            );
            assert.equal((await audit.listSources(tenant))[0].status, "delayed");
            targets = [];
            assert.equal((await audit.listSources(tenant))[0].status, "removed");
            const second = await audit.query({ before: first.nextCursor, limit: 1 }, tenant);
            assert.equal(second.items.length, 1);
            assert.equal(second.total, first.total);
            assert.deepEqual(await audit.query({}, randomUUID()), { items: [], total: 0 });
            await assert.rejects(audit.query({ before: first.nextCursor }, randomUUID()), {
                code: "INVALID_AUDIT_QUERY",
            });
        } finally {
            await pool.query("DELETE FROM assistant.audit_events WHERE tenant_id=$1", [tenant]);
            for (const table of [
                "mcp_protection_audit_events",
                "mcp_audit_event_quarantine",
                "mcp_audit_sync_state",
                "mcp_audit_dispatches",
            ])
                await pool.query(`DELETE FROM assistant.${table} WHERE source_id=$1`, [sourceId]);
        }
    },
);
