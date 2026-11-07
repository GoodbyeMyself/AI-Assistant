/** 会话 Run 反馈的租户边界、审计及保留期。 */

import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { VerifiedPrincipal } from "@assistant/context";
import { assertSensitiveInputSafe, SensitiveDataError } from "@assistant/contracts";
import { z } from "zod";
import { forbidden, notFound, ServiceError } from "../../shared/errors.js";

const inputSchema = z.object({
    rating: z.enum(["up", "down"]),
    note: z.string().trim().max(500).default(""),
}).strict();

const active = "f.created_at > now() - interval '720 hours'";
const columns = 'f.run_id AS "runId", f.rating, f.note, f.created_at AS "createdAt"';

/** 单条反馈；左连接未命中时标识为空。 */
interface FeedbackRow {
    runId: string | null;
    rating: "up" | "down" | null;
    note: string | null;
    createdAt: Date | null;
}

/** 管理列表额外带上所属会话和运行状态。 */
interface FeedbackListRow extends FeedbackRow {
    runId: string;
    sessionId: string;
    status: string;
    errorCode: string | null;
}
const ownedRun = `
    SELECT r.id FROM assistant.runs r
    JOIN assistant.sessions s ON s.id = r.session_id
    WHERE r.id = $1 AND r.tenant_id = $2 AND r.owner_id = $3
      AND s.tenant_id = $2 AND s.owner_id = $3 AND s.record->>'status' <> 'deleted'
      AND r.status IN ('completed', 'failed', 'cancelled')
`;

/** 反馈通过 Run 关联会话，禁止读取已删除会话或过期反馈。 */
export class RunFeedbackService {
    constructor(private readonly pool: Pool) {}

    /** 读取本人反馈。 */
    async get(runId: string, principal: VerifiedPrincipal) {
        const result = await this.pool.query<FeedbackRow>(
            `SELECT ${columns} FROM (${ownedRun}) target
             LEFT JOIN assistant.run_feedback f ON f.run_id = target.id AND ${active}`,
            [runId, principal.tenantId, principal.id],
        );
        const row = result.rows[0];
        if (!row) throw notFound();
        return row.runId ? row : null;
    }

    /** 一次读取会话中的本人反馈，避免历史消息逐条请求。 */
    async forSession(sessionId: string, principal: VerifiedPrincipal) {
        const result = await this.pool.query<FeedbackRow>(
            `SELECT ${columns} FROM assistant.run_feedback f
             JOIN assistant.runs r ON r.id = f.run_id
             JOIN assistant.sessions s ON s.id = r.session_id
             WHERE s.id = $1 AND r.tenant_id = $2 AND r.owner_id = $3
               AND s.tenant_id = $2 AND s.owner_id = $3 AND s.record->>'status' <> 'deleted'
               AND ${active}`,
            [sessionId, principal.tenantId, principal.id],
        );
        return { items: result.rows };
    }

    /** 首次提交或修改同一 Run 的反馈，审计与写入原子提交。 */
    async save(runId: string, principal: VerifiedPrincipal, input: unknown) {
        const parsed = inputSchema.safeParse(input);
        if (!parsed.success)
            throw new ServiceError("INVALID_INPUT", "反馈格式无效，说明最多 500 个字符。", 400);
        try {
            assertSensitiveInputSafe(parsed.data.note);
        } catch (error) {
            if (!(error instanceof SensitiveDataError)) throw error;
            throw new ServiceError("SENSITIVE_INPUT_BLOCKED", "请移除说明中的敏感信息。", 400);
        }
        const result = await this.pool.query<FeedbackRow>(
            `WITH saved AS (
                INSERT INTO assistant.run_feedback AS f (run_id, rating, note)
                SELECT target.id, $4, $5 FROM (${ownedRun} FOR SHARE OF s) target WHERE true
                ON CONFLICT (run_id) DO UPDATE SET rating = EXCLUDED.rating, note = EXCLUDED.note,
                    created_at = CASE WHEN ${active} THEN f.created_at ELSE now() END
                RETURNING ${columns}
            ), audit AS (
                INSERT INTO assistant.audit_events(id, owner_id, tenant_id, action, resource_id, outcome)
                SELECT $6, $3, $2, 'run.feedback.save', "runId"::text, 'success' FROM saved
            ) SELECT * FROM saved`,
            [runId, principal.tenantId, principal.id, parsed.data.rating, parsed.data.note, randomUUID()],
        );
        if (!result.rows[0]) throw notFound();
        return result.rows[0];
    }

    /** 撤回本人反馈。重复撤回只在实际移除记录时写审计。 */
    async remove(runId: string, principal: VerifiedPrincipal) {
        const result = await this.pool.query(
            `WITH target AS (${ownedRun} FOR SHARE OF s),
            removed AS (
                DELETE FROM assistant.run_feedback f USING target WHERE f.run_id = target.id
                RETURNING f.run_id
            ), audit AS (
                INSERT INTO assistant.audit_events(id, owner_id, tenant_id, action, resource_id, outcome)
                SELECT $4, $3, $2, 'run.feedback.remove', run_id::text, 'success' FROM removed
            ) SELECT id FROM target`,
            [runId, principal.tenantId, principal.id, randomUUID()],
        );
        if (!result.rows[0]) throw notFound();
    }

    /** 按评分分页读取同租户反馈及可选说明。 */
    async list(principal: VerifiedPrincipal, rating: string | null, before: string | null) {
        if (!principal.permissionScopes.includes("platform:admin")) throw forbidden();
        if ((rating !== null && rating !== "up" && rating !== "down") ||
            (before !== null && !z.string().uuid().safeParse(before).success))
            throw new ServiceError("INVALID_INPUT", "无效的反馈筛选。", 400);
        const result = await this.pool.query<FeedbackListRow>(
            `SELECT ${columns}, r.session_id AS "sessionId", r.status,
                    r.record->>'errorCode' AS "errorCode"
             FROM assistant.run_feedback f
             JOIN assistant.runs r ON r.id = f.run_id
             JOIN assistant.sessions s ON s.id = r.session_id
             WHERE r.tenant_id = $1 AND s.tenant_id = $1 AND s.owner_id = r.owner_id
               AND s.record->>'status' <> 'deleted' AND ${active}
               AND ($2::text IS NULL OR f.rating = $2)
               AND ($3::uuid IS NULL OR f.run_id < $3)
             ORDER BY f.run_id DESC LIMIT 21`,
            [principal.tenantId, rating, before],
        );
        const cursorSource = result.rows[19];
        return {
            items: result.rows.slice(0, 20),
            nextCursor: result.rows[20] && cursorSource ? cursorSource.runId : null,
        };
    }

    /** 物理清理已到期的反馈。 */
    async purgeExpired() {
        await this.pool.query(
            "DELETE FROM assistant.run_feedback WHERE created_at <= now() - interval '720 hours'",
        );
    }
}
