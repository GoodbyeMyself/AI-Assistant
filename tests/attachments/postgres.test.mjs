/** 验证PostgreSQL的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createPostgresStorage } from "../../apps/agent-server/dist/index.js";
import { AttachmentRepository } from "../../apps/agent-server/dist/modules/attachments/repository.js";
import { AttachmentService } from "../../apps/agent-server/dist/modules/attachments/service.js";
import { readAttachmentConfiguration } from "../../apps/agent-server/dist/modules/attachments/config.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_test"))
    throw new Error("TEST_DATABASE_URL must point to a dedicated database ending in _test.");

test("PostgreSQL persists attachments and run/message references across service restart", async () => {
    const root = await mkdtemp(join(tmpdir(), "assistant-attachment-pg-"));
    const principal = {
        id: randomUUID(),
        tenantId: randomUUID(),
        displayName: "Test",
        permissionScopes: [],
        authorizedObjectIds: [],
        authorizationRef: "test",
    };
    const config = { ...readAttachmentConfiguration({}), storageDirectory: root };
    let storage = await createPostgresStorage(databaseUrl, "test@1");
    let service = new AttachmentService(
        config,
        new AttachmentRepository(storage.store.pool),
        storage.store,
    );
    let sessionId;
    try {
        await service.initialize();
        const session = await storage.store.createSession(principal, "standalone");
        sessionId = session.id;
        const file = await service.upload(
            sessionId,
            new Request("http://test", {
                method: "POST",
                headers: { "x-file-name": "report.txt" },
                body: "Persistent report sample",
            }),
            principal,
        );
        assert.equal(file.status, "ready", file.error);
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
        const attachments = await service.selected(sessionId, [file.id], principal);
        const { run } = await storage.store.createRun({
            principal,
            sessionId,
            contextSnapshotId: snapshotId,
            message: "Read report",
            clientRequestId: "request",
            attachments,
        });
        await service.context(sessionId, attachments, principal, async (result) => {
            await storage.store.appendEvent(run.id, "attachment.read", result);
        });
        await storage.store.finishRun(run.id, "completed", {});
        await service.close();
        await storage.close();
        storage = await createPostgresStorage(databaseUrl, "test@1");
        service = new AttachmentService(
            config,
            new AttachmentRepository(storage.store.pool),
            storage.store,
        );
        await service.initialize();
        assert.equal((await service.require(sessionId, file.id, principal)).digest, file.digest);
        const page = await storage.store.listMessagePage(sessionId, principal, { limit: 20 });
        const message = page.items.find(({ role }) => role === "assistant");
        assert.deepEqual(message.executionEvents.findLast(({ type }) => type === "attachment.read").data, {
            attachmentId: file.id,
            name: file.name,
            outcome: "extracted",
        });
        assert.match(
            (await service.sections(sessionId, file.id, principal))[0].text,
            /Persistent report/,
        );
        assert.equal(
            (await storage.store.listMessages(sessionId, principal))[0].attachments[0].id,
            file.id,
        );
        assert.equal(
            (await storage.store.requireRun(run.id, principal)).attachments[0].digest,
            file.digest,
        );
        await assert.rejects(service.remove(sessionId, file.id, principal), {
            code: "ATTACHMENT_IN_USE",
        });
        await assert.rejects(
            service.require(sessionId, file.id, { ...principal, tenantId: "other" }),
            {
                code: "NOT_FOUND",
            },
        );
    } finally {
        await service.close();
        const db = storage.store.pool;
        if (sessionId) {
            await db.query("DELETE FROM assistant.messages WHERE session_id=$1", [sessionId]);
            await db.query(
                "DELETE FROM assistant.events WHERE run_id IN (SELECT id FROM assistant.runs WHERE session_id=$1)",
                [sessionId],
            );
            await db.query("DELETE FROM assistant.runs WHERE session_id=$1", [sessionId]);
            await db.query("DELETE FROM assistant.attachments WHERE tenant_id=$1", [
                principal.tenantId,
            ]);
            await db.query("DELETE FROM assistant.sessions WHERE id=$1", [sessionId]);
            await db.query("DELETE FROM assistant.context_snapshots WHERE tenant_id=$1", [
                principal.tenantId,
            ]);
            await db.query("DELETE FROM assistant.audit_events WHERE tenant_id=$1", [
                principal.tenantId,
            ]);
        }
        await storage.close();
        await rm(root, { recursive: true, force: true });
    }
});
