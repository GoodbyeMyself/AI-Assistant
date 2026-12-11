/** 固定版本实验及逐条执行记录。 */
import { randomUUID } from "node:crypto";
import type { VerifiedPrincipal } from "@assistant/context";
import type { EvaluationSetMember } from "@assistant/contracts";
import type { Pool } from "pg";
import { z } from "zod";
import { forbidden, notFound, ServiceError } from "../../shared/errors.js";

const uuid = z.string().uuid();
const startInput = z
    .object({
        setId: uuid,
        version: z.number().int().positive().max(2147483647),
        requestId: uuid,
    })
    .strict();
const expiry = "now() - interval '4320 hours'";
const columns = `id, actor, set_id AS "setId", set_version AS version,
    model_version AS "modelVersion", status, model_calls AS "modelCalls",
    created_at AS "createdAt", deadline_at AS "deadlineAt"`;

interface Experiment {
    id: string;
    actor: string;
    setId: string;
    version: number;
    modelVersion: string;
    status: "queued" | "running" | "authorization_required" | "completed" | "failed" | "cancelled";
    modelCalls: number;
    createdAt: Date;
    deadlineAt: Date;
}

export class EvaluationExperiments {
    constructor(private readonly pool: Pool) {}

    /** 同一操作者的同一请求只会创建一个实验。模型版本由服务端解析后传入。 */
    async create(input: unknown, modelVersion: string, principal: VerifiedPrincipal) {
        this.authorize(principal);
        const parsed = startInput.safeParse(input);
        if (!parsed.success) throw new ServiceError("INVALID_INPUT", "实验输入无效。", 400);
        const { setId, version, requestId } = parsed.data;
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            const id = randomUUID();
            const key = [principal.tenantId, principal.id, requestId];
            const inserted = await client.query<Experiment>(
                `INSERT INTO assistant.evaluation_experiments(id,tenant_id,actor,request_id,set_id,set_version,model_version,deadline_at)
                 VALUES ($4,$1,$2,$3,$5,$6,$7,now()+interval '20 minutes')
                 ON CONFLICT (tenant_id,actor,request_id) DO NOTHING RETURNING ${columns}`,
                [...key, id, setId, version, modelVersion],
            );
            const experiment = inserted.rows[0];
            if (!experiment) {
                const previous = await client.query<Experiment>(
                    `SELECT ${columns} FROM assistant.evaluation_experiments
                     WHERE tenant_id=$1 AND actor=$2 AND request_id=$3 AND created_at > ${expiry}`,
                    key,
                );
                const existing = previous.rows[0];
                if (
                    !existing ||
                    existing.setId !== setId.toLowerCase() ||
                    existing.version !== version ||
                    existing.modelVersion !== modelVersion
                )
                    throw new ServiceError(
                        "IDEMPOTENCY_CONFLICT",
                        "重复实验请求的配置不一致。",
                        409,
                    );
                await client.query("COMMIT");
                return existing;
            }

            const { rows } = await client.query<{ members: EvaluationSetMember[] }>(
                `SELECT v.members FROM assistant.evaluation_set_versions v
                 JOIN assistant.evaluation_sets s ON s.id=v.set_id
                 WHERE s.tenant_id=$1 AND s.id=$2 AND v.version=$3 AND s.created_at > ${expiry}
                 FOR SHARE OF s,v`,
                [principal.tenantId, setId, version],
            );
            const members = rows[0]?.members;
            if (!members) throw notFound();
            const valid = await client.query(
                `SELECT c.id FROM jsonb_to_recordset($2::jsonb) AS m("caseId" uuid, version integer)
                 JOIN assistant.evaluation_cases c ON c.id=m."caseId"
                 JOIN assistant.evaluation_versions v ON v.case_id=c.id AND v.version=m.version
                 WHERE c.tenant_id=$1 AND c.created_at > ${expiry} AND c.status='ready'
                 FOR SHARE OF c,v`,
                [principal.tenantId, JSON.stringify(members)],
            );
            if (members.length === 0 || members.length > 20 || valid.rowCount !== members.length)
                throw new ServiceError("CONFLICT", "用例集包含无法运行的成员。", 409);

            await client.query(
                `INSERT INTO assistant.evaluation_experiment_entries(experiment_id,position,case_id,case_version,request_id)
                 SELECT $1, position, case_id, case_version, request_id
                 FROM unnest($2::uuid[], $3::int[], $4::uuid[]) WITH ORDINALITY
                 AS member(case_id,case_version,request_id,position)`,
                [
                    id,
                    members.map((item) => item.caseId),
                    members.map((item) => item.version),
                    members.map(() => randomUUID()),
                ],
            );
            await client.query(
                `INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome)
                 VALUES ($1,$2,$3,'run.evaluation.experiment.create',$4,'success')`,
                [randomUUID(), principal.id, principal.tenantId, id],
            );
            await client.query("COMMIT");
            return experiment;
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    /** 在发出模型请求前原子扣减额度。 */
    async reserveModelCall(experimentId: string, principal: VerifiedPrincipal) {
        this.authorize(principal);
        const update = await this.pool.query(
            `UPDATE assistant.evaluation_experiments SET model_calls=model_calls+1
             WHERE id=$1 AND tenant_id=$2 AND actor=$3 AND status='running'
             AND deadline_at > now() AND model_calls < 100`,
            [experimentId, principal.tenantId, principal.id],
        );
        return update.rowCount === 1;
    }

    async read(id: string, principal: VerifiedPrincipal) {
        this.authorize(principal);
        if (!uuid.safeParse(id).success) throw notFound();
        const result = await this.pool.query<Experiment>(
            `SELECT ${columns} FROM assistant.evaluation_experiments
             WHERE id=$1 AND tenant_id=$2 AND created_at > ${expiry}`,
            [id, principal.tenantId],
        );
        const experiment = result.rows[0];
        if (!experiment) throw notFound();
        const entries = await this.pool.query(
            `SELECT position, case_id AS "caseId", case_version AS version, run_id AS "runId", status
             FROM assistant.evaluation_experiment_entries WHERE experiment_id=$1 ORDER BY position`,
            [id],
        );
        return { ...experiment, entries: entries.rows };
    }

    /** 领取下一条时同时校验身份、时限、预算与前序条目状态。 */
    async claimNext(experimentId: string, principal: VerifiedPrincipal) {
        this.authorize(principal);
        const { rows } = await this.pool.query<{
            position: number;
            requestId: string;
            input: string | null;
        }>(
            `WITH active AS (
                UPDATE assistant.evaluation_experiments e SET status='running'
                WHERE e.id=$1 AND e.tenant_id=$2 AND e.actor=$3
                AND e.status IN ('queued','running') AND e.deadline_at > now() AND e.model_calls < 100
                RETURNING e.id, e.tenant_id, e.set_id, e.set_version
            ), next AS (
                SELECT item.experiment_id, item.position FROM assistant.evaluation_experiment_entries item
                JOIN active ON active.id=item.experiment_id
                WHERE item.status='queued' AND NOT EXISTS (
                    SELECT 1 FROM assistant.evaluation_experiment_entries busy
                    WHERE busy.experiment_id=item.experiment_id AND busy.status IN ('dispatching','running')
                )
                ORDER BY item.position LIMIT 1 FOR UPDATE OF item
            ), claimed AS (
                UPDATE assistant.evaluation_experiment_entries item SET status='dispatching'
                FROM next WHERE item.experiment_id=next.experiment_id AND item.position=next.position
                AND item.status='queued'
                RETURNING item.*
            )
            SELECT item.position, item.request_id AS "requestId", v.material->>'input' AS input
            FROM claimed item JOIN active ON active.id=item.experiment_id
            LEFT JOIN assistant.evaluation_sets s ON s.id=active.set_id AND s.tenant_id=active.tenant_id
                AND s.created_at > ${expiry}
            LEFT JOIN assistant.evaluation_set_versions sv ON sv.set_id=s.id AND sv.version=active.set_version
            LEFT JOIN assistant.evaluation_cases c ON c.id=item.case_id AND c.tenant_id=active.tenant_id
                AND c.created_at > ${expiry} AND c.status='ready' AND sv.set_id IS NOT NULL
            LEFT JOIN assistant.evaluation_versions v ON v.case_id=c.id AND v.version=item.case_version`,
            [experimentId, principal.tenantId, principal.id],
        );
        return rows[0];
    }

    /** 对账只认当前实验条目请求发起的同租户只读 Run。 */
    async reconcile(experimentId: string, principal: VerifiedPrincipal) {
        this.authorize(principal);
        await this.pool.query(
            `UPDATE assistant.evaluation_experiment_entries item
             SET run_id=r.id, session_id=r.session_id,
                 status=CASE WHEN r.status IN ('queued','running') THEN 'running'
                             WHEN r.status='interrupted' THEN 'failed'
                             ELSE r.status END
             FROM assistant.evaluation_experiments e, assistant.runs r
             WHERE item.experiment_id=e.id AND e.id=$1 AND e.tenant_id=$2 AND e.actor=$3
             AND item.status IN ('dispatching','running')
             AND r.tenant_id=e.tenant_id AND r.owner_id=e.actor
             AND r.request_key='message:' || item.request_id::text
             AND r.record->'readOnlyEvaluation'='true'::jsonb
             AND r.record->>'evaluationExperimentId'=e.id::text
             AND (item.session_id IS NULL OR item.session_id=r.session_id)`,
            [experimentId, principal.tenantId, principal.id],
        );
        await this.pool.query(
            `UPDATE assistant.evaluation_experiments e
             SET status=CASE WHEN EXISTS (
                 SELECT 1 FROM assistant.evaluation_experiment_entries item
                 WHERE item.experiment_id=e.id AND item.status='queued'
             ) THEN 'failed' ELSE 'completed' END
             WHERE e.id=$1 AND e.tenant_id=$2 AND e.actor=$3 AND e.status IN ('queued','running')
             AND NOT EXISTS (
                 SELECT 1 FROM assistant.evaluation_experiment_entries item
                 WHERE item.experiment_id=e.id AND item.status IN ('dispatching','running')
             )
             AND (e.deadline_at <= now() OR e.model_calls >= 100 OR NOT EXISTS (
                 SELECT 1 FROM assistant.evaluation_experiment_entries item
                 WHERE item.experiment_id=e.id AND item.status='queued'
             ))`,
            [experimentId, principal.tenantId, principal.id],
        );
    }

    async purgeExpired() {
        await this.pool.query(
            `DELETE FROM assistant.evaluation_experiments WHERE created_at <= ${expiry}`,
        );
    }

    async failDispatch(id: string, position: number, principal: VerifiedPrincipal) {
        this.authorize(principal);
        await this.pool.query(
            `UPDATE assistant.evaluation_experiment_entries item SET status='unknown'
             FROM assistant.evaluation_experiments e WHERE e.id=item.experiment_id
             AND e.id=$1 AND item.position=$2 AND e.tenant_id=$3 AND e.actor=$4
             AND item.status='dispatching'`,
            [id, position, principal.tenantId, principal.id],
        );
    }

    async requireAuthorization(id: string, principal: VerifiedPrincipal) {
        this.authorize(principal);
        await this.pool.query(
            `UPDATE assistant.evaluation_experiments SET status='authorization_required'
             WHERE id=$1 AND tenant_id=$2 AND actor=$3 AND status IN ('queued','running')`,
            [id, principal.tenantId, principal.id],
        );
    }

    async stop(id: string, principal: VerifiedPrincipal) {
        this.authorize(principal);
        await this.pool.query(
            `UPDATE assistant.evaluation_experiments SET status='failed'
             WHERE id=$1 AND tenant_id=$2 AND actor=$3 AND status IN ('queued','running')`,
            [id, principal.tenantId, principal.id],
        );
    }

    async recover() {
        await this.pool.query(
            `UPDATE assistant.evaluation_experiment_entries item SET run_id=r.id, session_id=r.session_id,
             status=CASE WHEN r.status IN ('completed','failed','cancelled') THEN r.status ELSE 'unknown' END
             FROM assistant.evaluation_experiments e, assistant.runs r WHERE e.id=item.experiment_id
             AND item.status IN ('dispatching','running') AND r.tenant_id=e.tenant_id AND r.owner_id=e.actor
             AND r.request_key='message:' || item.request_id::text
             AND r.record->'readOnlyEvaluation'='true'::jsonb AND r.record->>'evaluationExperimentId'=e.id::text`,
        );
        await this.pool.query(
            `UPDATE assistant.evaluation_experiment_entries SET status='unknown' WHERE status IN ('dispatching','running')`,
        );
        await this.pool.query(
            `UPDATE assistant.evaluation_experiments SET status='failed' WHERE status IN ('queued','running')`,
        );
    }

    private authorize(principal: VerifiedPrincipal) {
        if (!principal.permissionScopes.includes("platform:admin")) throw forbidden();
    }
}
