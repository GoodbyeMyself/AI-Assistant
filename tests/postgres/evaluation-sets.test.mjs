/** 验证用例集的发布、租户边界和来源过期。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createPostgresStorage } from "../../apps/agent-server/dist/index.js";
import { EvaluationSets } from "../../apps/agent-server/dist/modules/session/evaluation-sets.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
    throw new Error("Evaluation sets require a dedicated *_test database.");

test("published membership is immutable and remains identifiable after source expiry", async () => {
    const storage = await createPostgresStorage(url, "test@1");
    const db = storage.store.pool;
    const service = new EvaluationSets(db);
    const tenantId = randomUUID();
    const principal = { id: "tester", tenantId, permissionScopes: ["platform:admin"] };
    const other = { ...principal, tenantId: randomUUID() };
    const caseId = randomUUID();
    const foreignCase = randomUUID();
    const material = {
        issue: "查询项目",
        input: "项目数是多少？",
        context: "",
        conditions: ["引用统计来源"],
    };
    const query = (params) => new URLSearchParams(params);
    try {
        for (const [id, tenant] of [
            [caseId, tenantId],
            [foreignCase, other.tenantId],
        ]) {
            await db.query(
                "INSERT INTO assistant.evaluation_cases(id,tenant_id,source_run_id,creator,status,revision) VALUES ($1,$2,$3,'tester','ready',2)",
                [id, tenant, randomUUID()],
            );
            await db.query(
                "INSERT INTO assistant.evaluation_versions(case_id,version,material) VALUES ($1,1,$2),($1,2,$3)",
                [id, material, { ...material, conditions: ["提供项目明细"] }],
            );
        }
        const { id } = await service.write({ action: "create", name: "项目评测" }, principal);
        const save = (revision, members) =>
            service.write({ action: "save", id, revision, members }, principal);
        const publish = (revision) => service.write({ action: "publish", id, revision }, principal);
        await assert.rejects(service.read(query({ id }), other), { status: 404 });
        await assert.rejects(service.write({ action: "publish", id, revision: 0 }, other), {
            status: 404,
        });
        await assert.rejects(service.read(query({}), { ...principal, permissionScopes: [] }), {
            status: 403,
        });
        await assert.rejects(save(0, [{ caseId: foreignCase, version: 1 }]), { status: 400 });
        await assert.rejects(publish(0), { status: 400 });
        await save(0, [{ caseId, version: 1 }]);
        await assert.rejects(save(0, []), { status: 409 });
        const results = await Promise.allSettled([publish(1), publish(1)]);
        assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
        assert.equal(results.find((result) => result.status === "rejected").reason.status, 409);
        await save(2, [{ caseId, version: 2 }]);
        const published = () => service.read(query({ id, version: "1" }), principal);
        assert.equal((await published()).resolved[0].version, 1);
        assert.deepEqual((await published()).resolved[0].material, material);
        await db.query(
            "UPDATE assistant.evaluation_cases SET created_at=now()-interval '181 days' WHERE id=$1",
            [caseId],
        );
        assert.equal((await published()).resolved[0].material, null);
        await assert.rejects(publish(3), { status: 400 });
        await db.query(
            "UPDATE assistant.evaluation_sets SET created_at=now()-interval '181 days' WHERE id=$1",
            [id],
        );
        await assert.rejects(published(), { status: 404 });
        await service.purgeExpired();
        assert.equal(
            (
                await db.query("SELECT 1 FROM assistant.evaluation_set_versions WHERE set_id=$1", [
                    id,
                ])
            ).rowCount,
            0,
        );
    } finally {
        try {
            await db.query("DELETE FROM assistant.evaluation_sets WHERE tenant_id=$1", [tenantId]);
            await db.query("DELETE FROM assistant.evaluation_cases WHERE id IN ($1,$2)", [
                caseId,
                foreignCase,
            ]);
            await db.query("DELETE FROM assistant.audit_events WHERE tenant_id=$1", [tenantId]);
        } finally {
            await storage.close();
        }
    }
});
