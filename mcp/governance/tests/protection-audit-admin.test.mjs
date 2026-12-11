/** 旧审计入口退役回归：任何业务角色或服务凭据均不能从此读取记录。 */

import assert from "node:assert/strict";
import test from "node:test";
import { handleProtectionAuditAdmin } from "../dist/http/protection-audit-admin.js";

test("retired audit endpoint does not authenticate business roles or read historical records", async (t) => {
    t.mock.method(globalThis, "fetch", async () => {
        throw new Error("Must not contact business identity or API");
    });
    for (const token of [undefined, "admin-token", "user-token", "discovery-token", "invalid"]) {
        const response = handleProtectionAuditAdmin(
            new Request("http://localhost/admin/protection-audit/query", {
                method: "POST",
                headers: token ? { authorization: `Bearer ${token}` } : {},
            }),
        );
        assert.equal(response.status, 410);
        assert.equal(response.headers.get("cache-control"), "no-store");
        const body = await response.json();
        assert.equal(body.error, "AUDIT_ENDPOINT_RETIRED");
        assert.equal(body.items, undefined);
    }
});

test("audit outbox is replayable, bounded and isolated from business credentials", async (t) => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { randomUUID } = await import("node:crypto");
    const { DatabaseSync } = await import("node:sqlite");
    const { prepareProtectionAudit, persistProtectionAudit } =
        await import("../dist/audit/protection-audit.js");
    const { handlePlatformAudit } = await import("../dist/http/platform-audit.js");
    const directory = mkdtempSync(join(tmpdir(), "audit-outbox-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const token = "s".repeat(64);
    for (const [name, value] of Object.entries({
        GOVERNANCE_PROTECTION_AUDIT_DIR: directory,
        GOVERNANCE_PLATFORM_AUDIT_TOKEN: token,
        GOVERNANCE_MCP_DISCOVERY_TOKEN: "d".repeat(64),
    })) {
        const prior = process.env[name];
        process.env[name] = value;
        t.after(() => {
            if (prior === undefined) delete process.env[name];
            else process.env[name] = prior;
        });
    }
    const callRef = randomUUID();
    const auth = {
        authInfo: { extra: { tenantId: "private-tenant", subjectId: "private-user" } },
        auditCallRef: callRef,
    };
    const event = {
        event: "data_protection",
        tool: "list_records",
        policyDigest: "a".repeat(64),
        status: "processed",
        removed: 1,
        masked: 2,
        policySnapshot: { version: "1", rules: [] },
    };

    /** 使用与平台相同的固定拉取契约。 */
    const query = (credential, afterSequence = 0) =>
        handlePlatformAudit(
            new Request("http://localhost/internal/platform-audit/events/query", {
                method: "POST",
                headers: { authorization: `Bearer ${credential}` },
                body: JSON.stringify({ afterSequence, limit: 1 }),
            }),
        );
    prepareProtectionAudit(auth);
    const db = new DatabaseSync(join(directory, "protection-audit.sqlite"));
    try {
        // 本地历史记录不应由新游标读取。
        db.prepare("INSERT INTO protection_events VALUES(?,?,?,?,?)").run(
            randomUUID(),
            new Date().toISOString(),
            "list_records",
            "processed",
            "{}",
        );
        persistProtectionAudit(event, auth);
        persistProtectionAudit(event, auth);
        const first = await (await query(token)).json();
        assert.equal(first.events.length, 1);
        assert.equal(first.events[0].callRef, callRef);
        assert.equal(first.events[0].snapshotStatus, "present");
        assert.deepEqual(first.events[0].policySnapshot, event.policySnapshot);
        assert.equal(first.events[0].sourceInstanceId, first.sourceInstanceId);
        assert.equal(JSON.stringify(first).includes("private-"), false);
        assert.deepEqual(await (await query(token)).json(), first);
        const second = await (await query(token, first.nextSequence)).json();
        assert.equal(second.events.length, 1);
        assert.deepEqual(first.backlog, { count: 1, oldestAt: second.events[0].occurredAt });
        assert.deepEqual(second.backlog, { count: 0, oldestAt: null });
        const empty = await (await query(token, second.nextSequence)).json();
        assert.deepEqual(empty.events, []);
        assert.deepEqual(empty.backlog, { count: 0, oldestAt: null });
        assert.deepEqual(await (await query("d".repeat(64))).json(), first);
        assert.equal((await query("business-token")).status, 401);

        db.exec(`CREATE TRIGGER reject_outbox BEFORE INSERT ON platform_audit_outbox
            BEGIN SELECT RAISE(ABORT,'test failure'); END`);
        assert.throws(() => persistProtectionAudit(event, auth));
        assert.equal(db.prepare("SELECT count(*) AS count FROM protection_events").get().count, 3);
    } finally {
        db.close();
    }
});
