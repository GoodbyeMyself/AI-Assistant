/** 当前租户的人工评测、版本与结果持久化。 */
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { VerifiedPrincipal } from "@assistant/context";
import { assertSensitiveInputSafe, SensitiveDataError } from "@assistant/contracts";
import type {
    EvaluationCase,
    EvaluationDetail,
    EvaluationMaterial,
    EvaluationRecord,
} from "@assistant/contracts";
import { z } from "zod";
import { forbidden, notFound, ServiceError } from "../../shared/errors.js";
import { EvaluationSets } from "./evaluation-sets.js";
import { EvaluationExperiments } from "./evaluation-experiments.js";

const uuid = z.string().uuid();
const line = z.string().trim().min(1).max(1000);
const status = z.enum(["pending", "ready", "closed"]);
const verdict = z.enum(["pass", "fail", "unknown"]);
const material = z
    .object({
        issue: line,
        input: line,
        context: z.string().trim().max(1000),
        conditions: z.array(line).min(1).max(20),
    })
    .strict();
const command = z.discriminatedUnion("action", [
    z.object({ action: z.literal("create"), runId: uuid, spanId: uuid.optional() }).strict(),
    z
        .object({
            action: z.literal("publish"),
            caseId: uuid,
            revision: z.number().int().nonnegative(),
            material,
        })
        .strict(),
    z
        .object({
            action: z.literal("close"),
            caseId: uuid,
            revision: z.number().int().nonnegative(),
            reason: line,
        })
        .strict(),
    z
        .object({
            action: z.literal("record"),
            caseId: uuid,
            runId: uuid,
            requestId: uuid,
            version: z.number().int().positive(),
            findings: z
                .array(z.object({ verdict, reason: line }).strict())
                .min(1)
                .max(20),
        })
        .strict(),
]);
const cutoff = "now() - interval '4320 hours'";
const visible = `tenant_id = $1 AND created_at > ${cutoff}`;
const columns =
    'id, source_run_id AS "sourceRunId", span_id AS "spanId", status, revision, close_reason AS "closeReason", created_at AS "createdAt"';
const resultColumns =
    'case_id AS "caseId", version, run_id AS "runId", request_id AS "requestId", actor, findings, verdict, created_at AS "createdAt"';
const conflict = () => new ServiceError("CONFLICT", "评测数据已变化，请刷新后核对。", 409);

/** 已经过权限校验的用例状态。 */
interface CaseRow {
    id: string;
    sourceRunId: string;
    status: z.infer<typeof status>;
    revision: number;
}

/** 评测管理服务复用轨迹可读性判断，并在 SQL 中限定租户。 */
export class RunEvaluationService {
    readonly sets: EvaluationSets;
    readonly experiments: EvaluationExperiments;

    constructor(
        private readonly pool: Pool,
        private readonly readTrace: (
            id: string,
            cursor: string | null,
            principal: VerifiedPrincipal,
        ) => Promise<{ spans: { id: string }[]; nextCursor?: string }>,
    ) {
        this.sets = new EvaluationSets(pool);
        this.experiments = new EvaluationExperiments(pool);
    }

    /** 读取分页用例、单个用例版本或分页评测结果。 */
    async read(query: URLSearchParams, principal: VerifiedPrincipal) {
        this.authorize(principal);
        const caseId = query.get("caseId");
        const cursor = query.get("cursor");
        const filter = query.get("status");
        const records = query.get("view") === "records";
        if (
            (caseId !== null && !uuid.safeParse(caseId).success) ||
            (cursor !== null &&
                !(records ? /^[1-9]\d{0,17}$/.test(cursor) : uuid.safeParse(cursor).success)) ||
            (filter !== null && !status.safeParse(filter).success)
        )
            throw new ServiceError("INVALID_INPUT", "无效的评测筛选。", 400);

        if (records) {
            const result = await this.pool.query<EvaluationRecord & { cursor: string }>(
                `SELECT ${resultColumns}, position::text AS cursor,
                    (SELECT material->'conditions' FROM assistant.evaluation_versions v
                     WHERE v.case_id = r.case_id AND v.version = r.version) AS conditions
                 FROM assistant.evaluation_results r
                 WHERE case_id IN (SELECT id FROM assistant.evaluation_cases WHERE ${visible})
                 AND ($2::uuid IS NULL OR case_id = $2)
                 AND ($3::bigint IS NULL OR position < $3)
                 ORDER BY position DESC LIMIT 21`,
                [principal.tenantId, caseId, cursor],
            );
            return {
                items: result.rows.slice(0, 20).map(({ cursor, ...record }) => {
                    void cursor;
                    return record;
                }),
                nextCursor: result.rows.length > 20 ? (result.rows[19]?.cursor ?? null) : null,
            };
        }

        if (caseId) {
            const result = await this.pool.query<Omit<EvaluationDetail, "sourceAvailable">>(
                `SELECT ${columns},
                   (SELECT rating FROM assistant.run_feedback
                    WHERE run_id = c.source_run_id AND created_at > now() - interval '720 hours') AS "sourceRating",
                   (SELECT jsonb_agg(jsonb_build_object('version', version, 'material', material) ORDER BY version DESC)
                    FROM assistant.evaluation_versions WHERE case_id = c.id) AS versions
                 FROM assistant.evaluation_cases c WHERE ${visible} AND id = $2`,
                [principal.tenantId, caseId],
            );
            const row = result.rows[0];
            if (!row) throw notFound();
            let sourceAvailable = true;
            try {
                await this.readTrace(row.sourceRunId, null, principal);
            } catch (error) {
                if (!(error instanceof ServiceError) || ![403, 404].includes(error.status))
                    throw error;
                sourceAvailable = false;
            }
            return {
                ...row,
                sourceAvailable,
                sourceRating: sourceAvailable ? row.sourceRating : null,
            };
        }

        const result = await this.pool.query<EvaluationCase>(
            `SELECT ${columns} FROM assistant.evaluation_cases WHERE ${visible}
             AND ($2::text IS NULL OR status = $2) AND ($3::uuid IS NULL OR id < $3)
             ORDER BY id DESC LIMIT 21`,
            [principal.tenantId, filter, cursor],
        );
        return {
            items: result.rows.slice(0, 20),
            nextCursor: result.rows.length > 20 ? (result.rows[19]?.id ?? null) : null,
        };
    }

    /** 校验输入并在同一事务提交变更和审计。 */
    async write(input: unknown, principal: VerifiedPrincipal) {
        this.authorize(principal);
        const parsed = command.safeParse(input);
        if (!parsed.success) throw new ServiceError("INVALID_INPUT", "评测输入无效。", 400);
        const data = parsed.data;
        try {
            if (data.action === "publish") assertSensitiveInputSafe(data.material);
            if (data.action === "close") assertSensitiveInputSafe(data.reason);
            if (data.action === "record") assertSensitiveInputSafe(data.findings);
        } catch (error) {
            if (!(error instanceof SensitiveDataError)) throw error;
            throw new ServiceError("INVALID_INPUT", "评测材料包含敏感内容。", 400);
        }
        if (data.action === "create") await this.checkTrace(data.runId, principal, data.spanId);
        if (data.action === "record") await this.checkTrace(data.runId, principal);
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            const output = await this.apply(client, data, principal);
            await client.query("COMMIT");
            return output;
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    /** 清理到期用例，外键级联清理其版本和结果。 */
    async purgeExpired() {
        await this.experiments.purgeExpired();
        await this.sets.purgeExpired();
        await this.pool.query(
            `DELETE FROM assistant.evaluation_cases WHERE created_at <= ${cutoff}`,
        );
    }

    /** 校验平台管理权限。 */
    private authorize(principal: VerifiedPrincipal) {
        if (!principal.permissionScopes.includes("platform:admin")) throw forbidden();
    }

    /** 核对轨迹读取权限及可选步骤所属 Run。 */
    private async checkTrace(runId: string, principal: VerifiedPrincipal, spanId?: string) {
        let cursor: string | null = null;
        do {
            const detail = await this.readTrace(runId, cursor, principal);
            if (!spanId || detail.spans.some((span) => span.id === spanId)) return;
            cursor = detail.nextCursor ?? null;
        } while (cursor !== null);
        throw notFound();
    }

    /** 写入前从当前租户核对终态 Run 与会话。 */
    private async terminal(client: PoolClient, runId: string, tenant: string) {
        const result = await client.query(
            `SELECT r.id FROM assistant.runs r JOIN assistant.sessions s ON s.id = r.session_id
             WHERE r.id = $1 AND r.tenant_id = $2 AND s.tenant_id = $2
             AND r.owner_id = s.owner_id AND s.record->>'status' <> 'deleted'
             AND r.status IN ('completed','failed','cancelled') FOR SHARE OF r, s`,
            [runId, tenant],
        );
        if (!result.rowCount) throw notFound();
    }

    /** 以用例行锁串行化版本变更和结果提交。 */
    private async apply(
        client: PoolClient,
        data: z.infer<typeof command>,
        principal: VerifiedPrincipal,
    ) {
        const tenant = principal.tenantId;
        if (data.action === "create") {
            await this.terminal(client, data.runId, tenant);
            await client.query(
                `DELETE FROM assistant.evaluation_cases
                 WHERE tenant_id = $1 AND source_run_id = $2 AND created_at <= ${cutoff}`,
                [tenant, data.runId],
            );
            const inserted = await client.query<{ id: string }>(
                `INSERT INTO assistant.evaluation_cases(id, tenant_id, source_run_id, span_id, creator)
                 VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, source_run_id) DO NOTHING RETURNING id`,
                [randomUUID(), tenant, data.runId, data.spanId ?? null, principal.id],
            );
            if (inserted.rows[0]) {
                await this.audit(client, principal, data.action, inserted.rows[0].id);
                return { id: inserted.rows[0].id };
            }
            const existing = await client.query<{ id: string }>(
                `SELECT id FROM assistant.evaluation_cases WHERE ${visible} AND source_run_id = $2`,
                [tenant, data.runId],
            );
            if (!existing.rows[0]) throw conflict();
            return { id: existing.rows[0].id };
        }

        const result = await client.query<CaseRow>(
            `SELECT ${columns} FROM assistant.evaluation_cases WHERE ${visible} AND id = $2 FOR UPDATE`,
            [tenant, data.caseId],
        );
        const row = result.rows[0];
        if (!row) throw notFound();
        if (data.action === "record") return this.record(client, data, row, principal);
        if (row.revision !== data.revision || row.status === "closed") throw conflict();
        const revision = row.revision + 1;
        if (data.action === "publish") {
            await client.query(
                "INSERT INTO assistant.evaluation_versions(case_id,version,material) VALUES ($1,$2,$3)",
                [row.id, revision, data.material],
            );
            await client.query(
                "UPDATE assistant.evaluation_cases SET revision=$2,status='ready' WHERE id=$1",
                [row.id, revision],
            );
        } else {
            if (row.status !== "pending") throw conflict();
            await client.query(
                "UPDATE assistant.evaluation_cases SET revision=$2,status='closed',close_reason=$3 WHERE id=$1",
                [row.id, revision, data.reason],
            );
        }
        await this.audit(client, principal, data.action, row.id);
        return { id: row.id };
    }

    /** 保存逐项判定，并以请求标识识别安全重试。 */
    private async record(
        client: PoolClient,
        data: Extract<z.infer<typeof command>, { action: "record" }>,
        row: CaseRow,
        principal: VerifiedPrincipal,
    ) {
        const previous = await client.query<EvaluationRecord & { matches: boolean }>(
            `SELECT ${resultColumns}, findings = $3::jsonb AS matches FROM assistant.evaluation_results
             WHERE case_id=$1 AND request_id=$2`,
            [row.id, data.requestId, JSON.stringify(data.findings)],
        );
        const existing = previous.rows[0];
        if (existing) {
            const { matches, ...stored } = existing;
            if (
                !matches ||
                stored.version !== data.version ||
                stored.runId !== data.runId ||
                stored.actor !== principal.id
            )
                throw conflict();
            return stored;
        }
        const version = await client.query<{ material: EvaluationMaterial }>(
            "SELECT material FROM assistant.evaluation_versions WHERE case_id=$1 AND version=$2",
            [row.id, data.version],
        );
        if (
            row.status !== "ready" ||
            version.rows[0]?.material.conditions.length !== data.findings.length
        )
            throw new ServiceError("INVALID_INPUT", "判定项与用例版本不一致。", 400);
        await this.terminal(client, data.runId, principal.tenantId);
        const values = data.findings.map((finding) => finding.verdict);
        const overall = values.includes("fail")
            ? "fail"
            : values.includes("unknown")
              ? "unknown"
              : "pass";
        const inserted = await client.query<EvaluationRecord>(
            `INSERT INTO assistant.evaluation_results(case_id, version, request_id, run_id, actor, findings, verdict)
             VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${resultColumns}`,
            [
                row.id,
                data.version,
                data.requestId,
                data.runId,
                principal.id,
                JSON.stringify(data.findings),
                overall,
            ],
        );
        await this.audit(client, principal, data.action, row.id);
        return inserted.rows[0];
    }

    /** 仅写入标识和动作，不记录复现材料或评审正文。 */
    private async audit(
        client: PoolClient,
        principal: VerifiedPrincipal,
        action: string,
        id: string,
    ) {
        await client.query(
            `INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome)
             VALUES ($1,$2,$3,$4,$5,'success')`,
            [randomUUID(), principal.id, principal.tenantId, `run.evaluation.${action}`, id],
        );
    }
}
