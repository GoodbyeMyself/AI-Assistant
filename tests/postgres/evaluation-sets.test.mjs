/** 验证用例集的发布、租户边界和来源过期。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createPostgresStorage } from "../../apps/agent-server/dist/index.js";
import { EvaluationSets } from "../../apps/agent-server/dist/modules/session/evaluation-sets.js";
import { EvaluationExperiments } from "../../apps/agent-server/dist/modules/session/evaluation-experiments.js";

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
        const seeded = await service.write(
            { action: "create", name: "带成员的草稿", members: [{ caseId, version: 1 }] },
            principal,
        );
        const draft = await service.read(query({ id: seeded.id }), principal);
        assert.deepEqual(draft.members, [{ caseId, version: 1 }]);
        assert.equal(draft.publishedVersion, 0);
        await assert.rejects(
            service.write(
                { action: "create", name: "无效成员", members: [{ caseId: foreignCase, version: 1 }] },
                principal,
            ),
            { status: 400 },
        );
        const sets = await service.read(query({}), principal);
        assert.equal(sets.items.length, 2);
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
        const experiments = new EvaluationExperiments(db);
        const request = { setId: id, version: 1, requestId: randomUUID() };
        const start = () => experiments.create(request, "test@1", principal);
        const [first, duplicate] = await Promise.all([start(), start()]);
        assert.equal(first.id, duplicate.id);
        await assert.rejects(experiments.create(request, "test@2", principal), { status: 409 });
        await assert.rejects(experiments.create(request, "test@1", other), { status: 404 });
        const claims = await Promise.all([
            experiments.claimNext(first.id, principal),
            experiments.claimNext(first.id, principal),
        ]);
        assert.equal(claims.filter(Boolean).length, 1);
        assert.equal(claims.find(Boolean).input, material.input);
        const reservations = await Promise.all(
            Array.from({ length: 105 }, () => experiments.reserveModelCall(first.id, principal)),
        );
        assert.equal(reservations.filter(Boolean).length, 100);
        assert.equal(await experiments.reserveModelCall(first.id, other), false);
        const session = await storage.store.createSession(principal, "standalone", "实验对账");
        const runId = randomUUID();
        try {
            await db.query(
                "INSERT INTO assistant.runs(id,session_id,owner_id,tenant_id,request_key,status,record) VALUES ($1,$2,$3,$4,$5,'completed',$6)",
                [
                    runId,
                    session.id,
                    principal.id,
                    tenantId,
                    "message:" + claims.find(Boolean).requestId,
                    { readOnlyEvaluation: true, evaluationExperimentId: first.id },
                ],
            );
            await experiments.reconcile(first.id, principal);
            const entry = await db.query(
                "SELECT status,run_id FROM assistant.evaluation_experiment_entries WHERE experiment_id=$1",
                [first.id],
            );
            assert.deepEqual(entry.rows, [{ status: "completed", run_id: runId }]);
        } finally {
            await db.query("DELETE FROM assistant.runs WHERE id=$1", [runId]);
            await db.query("DELETE FROM assistant.sessions WHERE id=$1", [session.id]);
        }
        await db.query(
            "UPDATE assistant.evaluation_cases SET created_at=now()-interval '181 days' WHERE id=$1",
            [caseId],
        );
        assert.equal((await published()).resolved[0].material, null);
        await assert.rejects(
            experiments.create({ ...request, requestId: randomUUID() }, "test@1", principal),
            { status: 409 },
        );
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
            await db.query("DELETE FROM assistant.evaluation_experiments WHERE tenant_id=$1", [
                tenantId,
            ]);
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
