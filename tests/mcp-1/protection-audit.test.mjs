/** 用专用数据库与显式 HTTP 替身验证 I3 归属、隔离和离线查询。 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import pg from "../../apps/agent-server/node_modules/pg/lib/index.js";
import { ProtectionAudit } from "../../apps/agent-server/dist/modules/mcp/protection-audit.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

test(
    "audit imports only correlated events and queries local history by tenant",
    {
        skip: !databaseUrl,
    },
    async (t) => {
        assert.ok(new URL(databaseUrl).pathname.endsWith("_test"));
        const pool = new pg.Pool({ connectionString: databaseUrl });
        t.after(() => pool.end());
        await pool.query("CREATE SCHEMA IF NOT EXISTS assistant");

        const tenant = randomUUID();
        const sourceId = randomUUID();
        const token = "s".repeat(64);
        const events = [];
        const remote = createServer(async (req, res) => {
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            assert.equal(req.url, "/internal/platform-audit/events/query");
            assert.equal(req.headers.authorization, `Bearer ${token}`);
            const { afterSequence } = JSON.parse(Buffer.concat(chunks).toString());
            const page = events.filter((event) => event.sequence > afterSequence);
            res.setHeader("content-type", "application/json");
            res.end(
                JSON.stringify({
                    sourceInstanceId: sourceId,
                    events: page,
                    nextSequence: page.at(-1)?.sequence ?? afterSequence,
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
        const audit = new ProtectionAudit(pool, () => [{ server, fingerprint: "test-target" }], {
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
            await audit.sync();
            const quarantined = await pool.query(
                "SELECT reason FROM assistant.mcp_audit_event_quarantine WHERE source_id=$1",
                [sourceId],
            );
            assert.deepEqual(quarantined.rows, [{ reason: "UNLINKED_DISPATCH" }]);

            // 重复标识发生冲突时，本批新增事件和游标都必须回滚。
            const uncommitted = { ...sample, eventId: randomUUID(), sequence: 4, callRef };
            events.push(uncommitted, { ...events[0], sequence: 5, removedCount: 9 });
            await audit.sync();
            const state = await pool.query(
                "SELECT cursor, last_error FROM assistant.mcp_audit_sync_state WHERE source_id=$1",
                [sourceId],
            );
            assert.equal(Number(state.rows[0].cursor), 3);
            assert.equal(state.rows[0].last_error, "AUDIT_SYNC_FAILED");

            await new Promise((resolve) => remote.close(resolve));
            const first = await audit.query({ limit: 1 }, tenant);
            assert.equal(first.items.length, 1);
            assert.deepEqual(first.items[0].policySnapshot, sample.policySnapshot);
            assert.equal(
                first.items[0].id,
                events[2].eventId > events[0].eventId ? events[2].eventId : events[0].eventId,
            );
            assert.equal(
                (await audit.query({ before: first.nextCursor, limit: 1 }, tenant)).items.length,
                1,
            );
            assert.deepEqual((await audit.query({}, randomUUID())).items, []);
            await assert.rejects(audit.query({ before: first.nextCursor }, randomUUID()), {
                code: "INVALID_AUDIT_QUERY",
            });
        } finally {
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
