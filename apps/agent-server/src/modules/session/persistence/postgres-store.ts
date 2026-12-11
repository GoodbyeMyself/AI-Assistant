/** PostgreSQL 实现的 AgentStore：会话/Run/事件/Evidence 持久化，无内存回退。 */

import { randomUUID } from "node:crypto";
import { MEMORY_SCHEMA } from "../../memory/schema.js";
import { forgetMemorySource, markMemoryRun } from "../../memory/worker.js";
import { setTimeout as delay } from "node:timers/promises";
import type { Pool, PoolClient } from "pg";
import type { ContextSnapshot, VerifiedPrincipal } from "@assistant/context";
import {
    validateInterruptResponse,
    type SessionPageOptions,
    type AssistantEvent,
    type AssistantEventType,
    type AssistantInterrupt,
    type ResumeRunRequest,
} from "@assistant/contracts";
import { resolveEvidence, type Evidence, type EvidenceRecord } from "@assistant/evidence";
import { ServiceError, notFound } from "../../../shared/errors.js";
import type { AgentStore } from "./agent-store.js";
import type { MessageRecord, PendingInterruptRecord, RunRecord, SessionRecord } from "./store.js";
import { readSessionPage, sessionPage } from "../history/session-page.js";
import { traceSummary } from "../history/trace-summary.js";
import { restoreMessageHistory } from "../history/restore.js";
import { firstMessageTitle, isDefaultSessionTitle } from "../history/title.js";
import { POSTGRES_SCHEMA_V1 } from "./postgres-schema.js";

type Db = Pool | PoolClient;
const TERMINAL = new Set(["interrupted", "completed", "failed", "cancelled"]);

async function transaction<T>(pool: Pool, operation: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await pool.connect();
    try {
        await db.query("BEGIN");
        const result = await operation(db);
        await db.query("COMMIT");
        return result;
    } catch (error) {
        await db.query("ROLLBACK");
        throw error;
    } finally {
        db.release();
    }
}

async function records<T>(db: Db, sql: string, values: readonly unknown[] = []): Promise<T[]> {
    const result = await db.query<{ record: T }>(sql, [...values]);
    return result.rows.map((row) => row.record);
}

/** 写入 assistant.audit_events，供平台与 Run 侧审计追溯。 */
async function audit(
    db: Db,
    principal: Pick<VerifiedPrincipal, "id" | "tenantId">,
    action: string,
    resourceId: string,
    outcome = "success",
): Promise<void> {
    await db.query(
        "INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome) VALUES($1,$2,$3,$4,$5,$6)",
        [randomUUID(), principal.id, principal.tenantId, action, resourceId, outcome],
    );
}

/** 单 Runner 部署的 durable store；所有读写走 PostgreSQL。 */
export class PostgresAgentStore implements AgentStore {
    /** 初始化实例依赖与状态。 */
    constructor(
        readonly pool: Pool,
        private readonly modelConfigVersion = "configured-model@1",
    ) {}

    /** 迁移 schema（advisory lock 防并发 DDL）。 */
    async setup(): Promise<void> {
        await transaction(this.pool, async (db) => {
            await db.query("SELECT pg_advisory_xact_lock(74102831)");
            await db.query(POSTGRES_SCHEMA_V1);
            await db.query(MEMORY_SCHEMA);
        });
    }

    /** 独占 Runner lease 取得后：将 queued/running Run 标为 SERVER_RESTARTED 失败。 */
    async recoverAbandonedRuns(): Promise<void> {
        await transaction(this.pool, async (db) => {
            const runs = await records<RunRecord>(
                db,
                "SELECT record FROM assistant.runs WHERE status IN ('queued','running') FOR UPDATE",
            );
            for (const run of runs) {
                await this.updateStatus(db, run, "failed", "SERVER_RESTARTED");
                await this.writeEvent(db, run, "run.failed", {
                    code: "SERVER_RESTARTED",
                    message: "The server restarted; start a new run to continue.",
                });
            }
        });
    }

    /** 保存快照。 */
    async saveSnapshot(snapshot: ContextSnapshot): Promise<void> {
        await transaction(this.pool, async (db) => {
            await db.query(
                "INSERT INTO assistant.context_snapshots(id,owner_id,tenant_id,record) VALUES($1,$2,$3,$4)",
                [snapshot.id, snapshot.ownerId, snapshot.tenantId, JSON.stringify(snapshot)],
            );
            await audit(
                db,
                { id: snapshot.ownerId, tenantId: snapshot.tenantId },
                "context.created",
                snapshot.id,
            );
        });
    }

    /** 检查必需的快照。 */
    async requireSnapshot(id: string, principal: VerifiedPrincipal): Promise<ContextSnapshot> {
        return this.snapshot(this.pool, id, principal);
    }

    /** 按 owner/tenant 加载 Context 快照，不存在则 404。 */
    private async snapshot(
        db: Db,
        id: string,
        principal: VerifiedPrincipal,
    ): Promise<ContextSnapshot> {
        const [value] = await records<ContextSnapshot>(
            db,
            "SELECT record FROM assistant.context_snapshots WHERE id=$1 AND owner_id=$2 AND tenant_id=$3",
            [id, principal.id, principal.tenantId],
        );
        if (value === undefined) throw notFound();
        return value;
    }

    /** 创建会话。 */
    async createSession(
        principal: VerifiedPrincipal,
        mode: SessionRecord["mode"],
        title?: string,
        modelId?: string,
    ): Promise<SessionRecord> {
        const record: SessionRecord = {
            id: randomUUID(),
            ownerId: principal.id,
            tenantId: principal.tenantId,
            threadId: randomUUID(),
            title: title ?? "New conversation",
            mode,
            status: "active",
            ...(modelId === undefined ? {} : { modelId }),
            createdAt: new Date().toISOString(),
        };
        await transaction(this.pool, async (db) => {
            await db.query(
                "INSERT INTO assistant.sessions(id,owner_id,tenant_id,record) VALUES($1,$2,$3,$4)",
                [record.id, principal.id, principal.tenantId, JSON.stringify(record)],
            );
            await audit(db, principal, "session.created", record.id);
        });
        return record;
    }

    /** 列出会话。 */
    listSessions(principal: VerifiedPrincipal, sentOnly = false): Promise<SessionRecord[]> {
        return records(
            this.pool,
            `SELECT record FROM assistant.sessions
       WHERE owner_id=$1 AND tenant_id=$2 AND record->>'status'<>'deleted'
         AND (NOT $3::boolean OR EXISTS (
             SELECT 1 FROM assistant.messages m WHERE m.session_id=sessions.id AND m.record->>'role'='user'
         ))
       ORDER BY created_at DESC,id DESC`,
            [principal.id, principal.tenantId, sentOnly],
        );
    }

    /** 列出会话分页。 */
    async listSessionPage(
        principal: VerifiedPrincipal,
        options: SessionPageOptions = {},
        sentOnly = false,
    ) {
        const { limit, cursor } = readSessionPage(options);
        const result = await this.pool.query<{ record: SessionRecord; cursor_time: string }>(
            `SELECT record, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time
       FROM assistant.sessions
       WHERE owner_id=$1 AND tenant_id=$2 AND record->>'status'='active'
         AND ($3::timestamptz IS NULL OR (created_at,id)<($3::timestamptz,$4::uuid))
         AND (NOT $6::boolean OR EXISTS (
             SELECT 1 FROM assistant.messages m WHERE m.session_id=sessions.id AND m.record->>'role'='user'
         ))
       ORDER BY created_at DESC,id DESC LIMIT $5`,
            [
                principal.id,
                principal.tenantId,
                cursor?.createdAt ?? null,
                cursor?.id ?? null,
                limit + 1,
                sentOnly,
            ],
        );
        return sessionPage(
            result.rows.map((row) => ({ record: row.record, cursorTime: row.cursor_time })),
            limit,
        );
    }

    /** 加载会话 record，可选 FOR UPDATE；deleted 视为不存在。 */
    private async session(
        db: Db,
        id: string,
        principal: VerifiedPrincipal,
        lock = false,
    ): Promise<SessionRecord> {
        const [value] = await records<SessionRecord>(
            db,
            `SELECT record FROM assistant.sessions WHERE id=$1 AND owner_id=$2 AND tenant_id=$3${lock ? " FOR UPDATE" : ""}`,
            [id, principal.id, principal.tenantId],
        );
        if (value === undefined || value.status === "deleted") throw notFound();
        return value;
    }

    /** 检查必需的会话。 */
    requireSession(id: string, principal: VerifiedPrincipal): Promise<SessionRecord> {
        return this.session(this.pool, id, principal);
    }

    /** 更新标题/归档/模型 id；运行或 pending interrupt 期间禁止换模型。 */
    async patchSession(
        id: string,
        principal: VerifiedPrincipal,
        patch: { title?: string; archived?: boolean; modelId?: string },
    ): Promise<SessionRecord> {
        return transaction(this.pool, async (db) => {
            const record = await this.session(db, id, principal, true);
            if (patch.modelId !== undefined) {
                const busy = await db.query(
                    "SELECT 1 FROM assistant.runs WHERE session_id=$1 AND status IN ('queued','running') UNION ALL SELECT 1 FROM assistant.interrupts WHERE session_id=$1 AND status='pending'",
                    [id],
                );
                if (busy.rowCount)
                    throw new ServiceError("RUN_CONFLICT", "执行或二次确认期间不能切换模型。", 409);
                record.modelId = patch.modelId;
            }
            if (patch.title !== undefined) record.title = patch.title;
            if (patch.archived !== undefined)
                record.status = patch.archived ? "archived" : "active";
            await db.query("UPDATE assistant.sessions SET record=$2,updated_at=now() WHERE id=$1", [
                id,
                JSON.stringify(record),
            ]);
            await audit(db, principal, "session.updated", id);
            return record;
        });
    }

    /** 该 model id 是否存在 queued/running Run 或 pending interrupt。 */
    async hasUnfinishedModelRuns(modelId: string): Promise<boolean> {
        const result = await this.pool.query(
            "SELECT 1 FROM assistant.runs r WHERE split_part(r.record->>'modelConfigVersion','@',1)=$1 AND (r.status IN ('queued','running') OR EXISTS(SELECT 1 FROM assistant.interrupts i WHERE i.run_id=r.id AND i.status='pending')) LIMIT 1",
            [modelId],
        );
        return !!result.rowCount;
    }

    /** 删除会话。 */
    async deleteSession(id: string, principal: VerifiedPrincipal): Promise<void> {
        await transaction(this.pool, async (db) => {
            const record = await this.session(db, id, principal, true);
            const active = await db.query(
                "SELECT 1 FROM assistant.runs WHERE session_id=$1 AND status IN ('queued','running')",
                [id],
            );
            if (active.rowCount)
                throw new ServiceError(
                    "RUN_CONFLICT",
                    "Cancel the active run before deleting the session.",
                    409,
                );
            record.status = "deleted";
            await db.query("UPDATE assistant.sessions SET record=$2,updated_at=now() WHERE id=$1", [
                id,
                JSON.stringify(record),
            ]);
            await forgetMemorySource(db, id);
            await audit(db, principal, "session.deleted", id);
        });
    }

    /** 检查可用。 */
    private async assertAvailable(db: Db, session: SessionRecord): Promise<void> {
        if (session.status !== "active")
            throw new ServiceError("SESSION_NOT_ACTIVE", "Session is not active.", 409);
        const active = await db.query(
            "SELECT 1 FROM assistant.runs WHERE session_id=$1 AND status IN ('queued','running')",
            [session.id],
        );
        if (active.rowCount)
            throw new ServiceError("RUN_CONFLICT", "The session already has an active run.", 409);
    }

    /** 插入 runs 行并写 run.created 审计。 */
    private async insertRun(db: Db, run: RunRecord, requestKey: string): Promise<void> {
        await db.query(
            "INSERT INTO assistant.runs(id,session_id,owner_id,tenant_id,request_key,status,record) VALUES($1,$2,$3,$4,$5,$6,$7)",
            [
                run.id,
                run.sessionId,
                run.ownerId,
                run.tenantId,
                requestKey,
                run.status,
                JSON.stringify(run),
            ],
        );
        await audit(db, { id: run.ownerId, tenantId: run.tenantId }, "run.created", run.id);
    }

    /** 创建运行。 */
    async createRun(input: Parameters<AgentStore["createRun"]>[0]) {
        return transaction(this.pool, async (db) => {
            const session = await this.session(db, input.sessionId, input.principal, true);
            const [existing] = await records<RunRecord>(
                db,
                "SELECT record FROM assistant.runs WHERE session_id=$1 AND request_key=$2",
                [session.id, `message:${input.clientRequestId}`],
            );
            if (existing !== undefined) return { run: existing, created: false };
            if (
                input.expectedModelId !== undefined &&
                input.expectedModelId !== (session.modelId ?? "")
            )
                throw new ServiceError(
                    "MODEL_CONFIGURATION_CONFLICT",
                    "会话模型已变化，请刷新后重试。",
                    409,
                );
            await this.snapshot(db, input.contextSnapshotId, input.principal);
            const pending = await db.query(
                "SELECT 1 FROM assistant.interrupts WHERE session_id=$1 AND status='pending'",
                [session.id],
            );
            if (pending.rowCount)
                throw new ServiceError(
                    "INTERRUPT_RESUME_REQUIRED",
                    "Resolve the pending interrupt before starting another run.",
                    409,
                );
            await this.assertAvailable(db, session);
            if (isDefaultSessionTitle(session.title)) {
                const previous = await db.query(
                    "SELECT 1 FROM assistant.messages WHERE session_id=$1 AND record->>'role'='user' LIMIT 1",
                    [session.id],
                );
                const title = firstMessageTitle(input.message);
                if (!previous.rowCount && title !== undefined) {
                    session.title = title;
                    await db.query(
                        "UPDATE assistant.sessions SET record=$2,updated_at=now() WHERE id=$1",
                        [session.id, JSON.stringify(session)],
                    );
                }
            }
            const run: RunRecord = {
                id: randomUUID(),
                sessionId: session.id,
                ownerId: input.principal.id,
                tenantId: input.principal.tenantId,
                contextSnapshotId: input.contextSnapshotId,
                clientRequestId: input.clientRequestId,
                message: input.message,
                ...(input.readOnlyEvaluation ? { readOnlyEvaluation: true } : {}),
                ...(input.evaluationExperimentId
                    ? { evaluationExperimentId: input.evaluationExperimentId }
                    : {}),
                ...(input.attachments?.length ? { attachments: input.attachments } : {}),
                modelConfigVersion: input.modelConfigVersion ?? this.modelConfigVersion,
                status: "queued",
                createdAt: new Date().toISOString(),
            };
            await this.insertRun(db, run, `message:${input.clientRequestId}`);
            if (run.attachments?.length)
                await db.query(
                    "INSERT INTO assistant.attachment_run_refs(attachment_id,run_id) SELECT unnest($1::uuid[]),$2::uuid",
                    [run.attachments.map((file) => file.id), run.id],
                );
            await this.writeMessage(db, {
                sessionId: session.id,
                runId: run.id,
                role: "user",
                content: run.message,
                ...(run.attachments?.length ? { attachments: run.attachments } : {}),
                evidenceRefs: [],
            });
            return { run, created: true };
        });
    }

    /** 获取运行追踪摘要。 */
    async getRunTraceSummary(id: string, principal: VerifiedPrincipal) {
        const result = await this.pool.query<{
            run: Parameters<typeof traceSummary>[0];
            title: string;
            session_status: SessionRecord["status"];
        }>(
            `SELECT jsonb_strip_nulls(jsonb_build_object(
         'id',r.id, 'sessionId',r.session_id, 'ownerId',r.owner_id, 'status',r.status,
         'modelConfigVersion',r.record->>'modelConfigVersion', 'contextSnapshotId',r.record->>'contextSnapshotId',
         'createdAt',r.record->>'createdAt', 'mcpConfigVersion',r.record->>'mcpConfigVersion',
         'resumedFromRunId',r.record->>'resumedFromRunId'
       )) AS run, s.record->>'title' AS title, s.record->>'status' AS session_status
       FROM assistant.runs r JOIN assistant.sessions s ON s.id=r.session_id
         AND s.tenant_id=r.tenant_id AND s.owner_id=r.owner_id
       WHERE r.id=$1 AND r.tenant_id=$2 AND ($3::boolean OR (r.owner_id=$4 AND s.record->>'status'<>'deleted'))`,
            [
                id,
                principal.tenantId,
                principal.permissionScopes.includes("platform:admin"),
                principal.id,
            ],
        );
        const row = result.rows[0];
        if (!row) throw notFound();
        return traceSummary(row.run, row.title, row.session_status);
    }

    /** 管理员查询 Run 终态（含已删会话），不返回消息正文。 */
    async getRunRetentionStatus(
        id: string,
        principal: VerifiedPrincipal,
    ): Promise<RunRecord["status"] | undefined> {
        if (!principal.permissionScopes.includes("platform:admin"))
            throw new ServiceError("FORBIDDEN", "Retention permission required.", 403);
        const result = await this.pool.query<{ status: RunRecord["status"] }>(
            "SELECT status FROM assistant.runs WHERE id=$1 AND tenant_id=$2",
            [id, principal.tenantId],
        );
        return result.rows[0]?.status;
    }

    /** 获取运行键Rotation状态。 */
    async getRunKeyRotationStatus(
        id: string,
        principal: VerifiedPrincipal,
    ): Promise<RunRecord["status"] | undefined> {
        if (!principal.permissionScopes.includes("platform:admin"))
            throw new ServiceError("FORBIDDEN", "Key management permission required.", 403);
        const result = await this.pool.query<{ status: RunRecord["status"] }>(
            "SELECT status FROM assistant.runs WHERE id=$1 AND tenant_id=$2",
            [id, principal.tenantId],
        );
        return result.rows[0]?.status;
    }

    /** 检查必需的运行。 */
    async requireRun(id: string, principal: VerifiedPrincipal): Promise<RunRecord> {
        return this.run(this.pool, id, principal);
    }

    /** 附件是否仍被某 Run 引用（删除附件前检查）。 */
    async hasAttachmentReference(id: string): Promise<boolean> {
        const result = await this.pool.query(
            "SELECT 1 FROM assistant.attachment_run_refs WHERE attachment_id=$1 LIMIT 1",
            [id],
        );
        return Boolean(result.rowCount);
    }

    /** 运行当前状态。 */
    private async run(db: Db, id: string, principal: VerifiedPrincipal): Promise<RunRecord> {
        const [run] = await records<RunRecord>(
            db,
            "SELECT r.record FROM assistant.runs r JOIN assistant.sessions s ON s.id=r.session_id WHERE r.id=$1 AND r.owner_id=$2 AND r.tenant_id=$3 AND s.record->>'status'<>'deleted'",
            [id, principal.id, principal.tenantId],
        );
        if (run === undefined) throw notFound();
        return run;
    }

    /** FOR UPDATE 加载 Run，供状态迁移与事件写入。 */
    private async lockedRun(db: PoolClient, id: string): Promise<RunRecord> {
        const [run] = await records<RunRecord>(
            db,
            "SELECT record FROM assistant.runs WHERE id=$1 FOR UPDATE",
            [id],
        );
        if (run === undefined) throw notFound();
        return run;
    }

    /** 更新状态。 */
    private async updateStatus(
        db: Db,
        run: RunRecord,
        status: RunRecord["status"],
        errorCode?: string,
    ): Promise<void> {
        run.status = status;
        if (errorCode !== undefined) run.errorCode = errorCode;
        await db.query(
            "UPDATE assistant.runs SET status=$2,record=$3,updated_at=now() WHERE id=$1",
            [run.id, status, JSON.stringify(run)],
        );
        await audit(
            db,
            { id: run.ownerId, tenantId: run.tenantId },
            `run.${status}`,
            run.id,
            errorCode ?? "success",
        );
    }

    /** 设置运行状态。 */
    async setRunStatus(id: string, status: RunRecord["status"], errorCode?: string): Promise<void> {
        await transaction(this.pool, async (db) => {
            const run = await this.lockedRun(db, id);
            if (TERMINAL.has(run.status) && run.status !== status) return;
            await this.updateStatus(db, run, status, errorCode);
        });
    }

    /** 结束运行。 */
    async finishRun(
        id: string,
        status: "interrupted" | "completed" | "failed" | "cancelled",
        data: Record<string, unknown>,
        errorCode?: string,
        learn = false,
    ): Promise<void> {
        await transaction(this.pool, async (db) => {
            const run = await this.lockedRun(db, id);
            if (TERMINAL.has(run.status)) return;
            await this.updateStatus(db, run, status, errorCode);
            await this.writeEvent(db, run, `run.${status}`, data);
            if (learn && status === "completed") await markMemoryRun(db, id);
        });
    }

    /** 注册中断。 */
    async registerInterrupts(
        runId: string,
        interrupts: readonly AssistantInterrupt[],
    ): Promise<void> {
        await transaction(this.pool, async (db) => {
            const run = await this.lockedRun(db, runId);
            for (const value of interrupts) {
                const record: PendingInterruptRecord = {
                    ...value,
                    runId,
                    sessionId: run.sessionId,
                    ownerId: run.ownerId,
                    tenantId: run.tenantId,
                    status: "pending",
                    createdAt: new Date().toISOString(),
                };
                await db.query(
                    "INSERT INTO assistant.interrupts(id,run_id,session_id,status,record) VALUES($1,$2,$3,$4,$5)",
                    [value.id, runId, run.sessionId, record.status, JSON.stringify(record)],
                );
            }
        });
    }

    /** 检查必需的中断。 */
    async requireInterrupt(
        runId: string,
        interruptId: string,
        principal: VerifiedPrincipal,
    ): Promise<PendingInterruptRecord> {
        await this.requireRun(runId, principal);
        const [value] = await records<PendingInterruptRecord>(
            this.pool,
            "SELECT record FROM assistant.interrupts WHERE run_id=$1 AND id=$2",
            [runId, interruptId],
        );
        if (value === undefined) throw notFound();
        return value;
    }

    /** 查找待处理中断。 */
    async findPendingInterrupt(
        sessionId: string,
        interruptId: string,
        principal: VerifiedPrincipal,
    ): Promise<PendingInterruptRecord> {
        await this.requireSession(sessionId, principal);
        const [value] = await records<PendingInterruptRecord>(
            this.pool,
            "SELECT record FROM assistant.interrupts WHERE session_id=$1 AND id=$2 ORDER BY (status='pending') DESC,created_at DESC LIMIT 1",
            [sessionId, interruptId],
        );
        if (value === undefined) throw notFound();
        return value;
    }

    /** 创建恢复运行。 */
    async createResumeRun(input: {
        principal: VerifiedPrincipal;
        interruptedRunId: string;
        response: ResumeRunRequest;
    }) {
        return transaction(this.pool, async (db) => {
            const interruptedRun = await this.run(db, input.interruptedRunId, input.principal);
            const session = await this.session(db, interruptedRun.sessionId, input.principal, true);
            const key = `resume:${input.response.clientRequestId}`;
            const [existing] = await records<RunRecord>(
                db,
                "SELECT record FROM assistant.runs WHERE session_id=$1 AND request_key=$2",
                [session.id, key],
            );
            if (existing !== undefined) return { run: existing, interruptedRun, created: false };
            const [interrupt] = await records<PendingInterruptRecord>(
                db,
                "SELECT record FROM assistant.interrupts WHERE run_id=$1 AND id=$2 FOR UPDATE",
                [interruptedRun.id, input.response.interruptId],
            );
            if (interrupt === undefined) throw notFound();
            if (interrupt.status !== "pending")
                throw new ServiceError(
                    "INTERRUPT_ALREADY_RESOLVED",
                    "Interrupt is no longer pending.",
                    409,
                );
            if (interruptedRun.status !== "interrupted")
                throw new ServiceError("RUN_NOT_INTERRUPTED", "Run is not awaiting input.", 409);
            try {
                validateInterruptResponse(interrupt, input.response);
            } catch {
                throw new ServiceError(
                    "INVALID_INPUT",
                    "Form values or response type are invalid.",
                    400,
                );
            }
            if (
                input.response.status === "resolved" &&
                interrupt.expiresAt !== undefined &&
                Date.parse(interrupt.expiresAt) <= Date.now()
            )
                throw new ServiceError("INTERRUPT_EXPIRED", "Interrupt has expired.", 409);
            await this.assertAvailable(db, session);
            const run: RunRecord = {
                id: randomUUID(),
                sessionId: session.id,
                ownerId: input.principal.id,
                tenantId: input.principal.tenantId,
                contextSnapshotId: interruptedRun.contextSnapshotId,
                clientRequestId: input.response.clientRequestId,
                message: "",
                modelConfigVersion: interruptedRun.modelConfigVersion,
                status: "queued",
                resumedFromRunId: interruptedRun.id,
                interruptId: interrupt.id,
                createdAt: new Date().toISOString(),
            };
            await this.insertRun(db, run, key);
            interrupt.status = input.response.status;
            interrupt.resolvedAt = new Date().toISOString();
            await db.query(
                "UPDATE assistant.interrupts SET status=$3,record=$4,updated_at=now() WHERE run_id=$1 AND id=$2",
                [interruptedRun.id, interrupt.id, interrupt.status, JSON.stringify(interrupt)],
            );
            return { run, interruptedRun, created: true };
        });
    }

    /** 写入消息。 */
    private async writeMessage(
        db: Db,
        input: Omit<MessageRecord, "id" | "createdAt">,
    ): Promise<MessageRecord> {
        const record = { ...input, id: randomUUID(), createdAt: new Date().toISOString() };
        await db.query(
            "INSERT INTO assistant.messages(id,session_id,run_id,record) VALUES($1,$2,$3,$4)",
            [record.id, record.sessionId, record.runId, JSON.stringify(record)],
        );
        return record;
    }

    /** 插入 assistant.messages（Runner 流式 delta 与最终消息）。 */
    addMessage(input: Omit<MessageRecord, "id" | "createdAt">): Promise<MessageRecord> {
        return this.writeMessage(this.pool, input);
    }

    /** 列出消息。 */
    async listMessages(sessionId: string, principal: VerifiedPrincipal): Promise<MessageRecord[]> {
        await this.requireSession(sessionId, principal);
        const messages = await records<MessageRecord>(
            this.pool,
            "SELECT record FROM assistant.messages WHERE session_id=$1 ORDER BY created_at,id",
            [sessionId],
        );
        const events = await records<AssistantEvent>(
            this.pool,
            "SELECT e.record FROM assistant.events e JOIN assistant.runs r ON r.id=e.run_id WHERE r.session_id=$1 AND e.record->>'type' IN ('view.created','run.commentary','attachment.read','tool.started','tool.completed','tool.failed','subagent.started','subagent.completed','run.started','run.completed','run.failed','run.cancelled','run.interrupted') ORDER BY e.created_at,e.sequence",
            [sessionId],
        );
        const runs = await records<RunRecord>(
            this.pool,
            "SELECT record FROM assistant.runs WHERE session_id=$1 ORDER BY created_at,id",
            [sessionId],
        );
        // The session may have been deleted while its history was being read.
        await this.requireSession(sessionId, principal);
        return restoreMessageHistory(messages, runs, events);
    }

    /** 游标使用数据库时间精度，消息和事件仅读取本页 Run。 */
    async listMessagePage(
        sessionId: string,
        principal: VerifiedPrincipal,
        options: SessionPageOptions,
    ) {
        await this.requireSession(sessionId, principal);
        const { limit, cursor } = readSessionPage(options);
        const { rows } = await this.pool.query<{ record: RunRecord; cursor_time: string }>(
            `SELECT record, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time
             FROM assistant.runs WHERE session_id=$1
             ${cursor ? "AND (created_at,id)<($3::timestamptz,$4::uuid)" : ""}
             ORDER BY created_at DESC,id DESC LIMIT $2`,
            cursor ? [sessionId, limit + 1, cursor.createdAt, cursor.id] : [sessionId, limit + 1],
        );
        const page = sessionPage(
            rows.map((row) => ({ record: row.record, cursorTime: row.cursor_time })),
            limit,
        );
        const runs = page.items.reverse();
        const ids = runs.map((run) => run.id);
        const parents = runs.flatMap((run) => (run.resumedFromRunId ? [run.resumedFromRunId] : []));
        const [messages, events, lineage] = await Promise.all([
            records<MessageRecord>(
                this.pool,
                "SELECT record FROM assistant.messages WHERE run_id=ANY($1::uuid[]) ORDER BY created_at,id",
                [ids],
            ),
            records<AssistantEvent>(
                this.pool,
                "SELECT record FROM assistant.events WHERE run_id=ANY($1::uuid[]) AND record->>'type' IN ('view.created','run.commentary','attachment.read','tool.started','tool.completed','tool.failed','subagent.started','subagent.completed','run.started','run.completed','run.failed','run.cancelled','run.interrupted')",
                [ids],
            ),
            parents.length
                ? records<RunRecord>(
                      this.pool,
                      "SELECT record FROM assistant.runs WHERE session_id=$1 AND id=ANY($2::uuid[])",
                      [sessionId, parents],
                  )
                : [],
        ]);
        await this.requireSession(sessionId, principal);
        return { ...page, items: restoreMessageHistory(messages, runs, events, lineage) };
    }

    /** 列出待处理中断。 */
    async listPendingInterrupts(
        sessionId: string,
        principal: VerifiedPrincipal,
    ): Promise<PendingInterruptRecord[]> {
        await this.requireSession(sessionId, principal);
        return records(
            this.pool,
            "SELECT record FROM assistant.interrupts WHERE session_id=$1 AND status='pending' ORDER BY created_at,id",
            [sessionId],
        );
    }

    /** 写入事件。 */
    private async writeEvent(
        db: Db,
        run: RunRecord,
        type: AssistantEventType,
        data: Record<string, unknown>,
    ): Promise<AssistantEvent> {
        const result = await db.query<{ sequence: number }>(
            "SELECT COALESCE(MAX(sequence),0)+1 AS sequence FROM assistant.events WHERE run_id=$1",
            [run.id],
        );
        const sequence = result.rows[0]!.sequence;
        const event: AssistantEvent = {
            schemaVersion: "1",
            eventId: `${run.id}:${sequence}`,
            sequence,
            sessionId: run.sessionId,
            runId: run.id,
            timestamp: new Date().toISOString(),
            type,
            data,
        };
        await db.query(
            "INSERT INTO assistant.events(event_id,run_id,sequence,record) VALUES($1,$2,$3,$4)",
            [event.eventId, run.id, sequence, JSON.stringify(event)],
        );
        if (type.startsWith("tool.") || type.startsWith("approval."))
            await audit(
                db,
                { id: run.ownerId, tenantId: run.tenantId },
                type,
                run.id,
                type === "tool.failed" ? "failure" : "success",
            );
        return event;
    }

    /** 追加事件。 */
    appendEvent(
        runId: string,
        type: AssistantEventType,
        data: Record<string, unknown>,
    ): Promise<AssistantEvent> {
        return transaction(this.pool, async (db) =>
            this.writeEvent(db, await this.lockedRun(db, runId), type, data),
        );
    }

    /** 列出事件。 */
    async listEvents(
        runId: string,
        principal: VerifiedPrincipal,
        afterEventId?: string,
    ): Promise<AssistantEvent[]> {
        await this.requireRun(runId, principal);
        let sequence = 0;
        if (afterEventId !== undefined) {
            const found = await this.pool.query<{ sequence: number }>(
                "SELECT sequence FROM assistant.events WHERE run_id=$1 AND event_id=$2",
                [runId, afterEventId],
            );
            if (found.rows[0] === undefined)
                throw new ServiceError("EVENT_CURSOR_EXPIRED", "Event cursor is unavailable.", 409);
            sequence = found.rows[0].sequence;
        }
        return records(
            this.pool,
            "SELECT record FROM assistant.events WHERE run_id=$1 AND sequence>$2 ORDER BY sequence",
            [runId, sequence],
        );
    }

    /** SSE 轮询：Run 未终态时每 200ms 拉取新 events。 */
    async *streamEvents(
        runId: string,
        principal: VerifiedPrincipal,
        afterEventId?: string,
    ): AsyncGenerator<AssistantEvent> {
        let cursor = afterEventId;
        while (true) {
            const events = await this.listEvents(runId, principal, cursor);
            for (const event of events) {
                cursor = event.eventId;
                yield event;
            }
            const run = await this.requireRun(runId, principal);
            if (TERMINAL.has(run.status)) {
                const terminal = await this.pool.query(
                    "SELECT 1 FROM assistant.events WHERE run_id=$1 AND record->>'type'=$2",
                    [runId, `run.${run.status}`],
                );
                if (
                    terminal.rowCount &&
                    (await this.listEvents(runId, principal, cursor)).length === 0
                )
                    return;
            }
            await delay(200);
        }
    }

    /** 插入 Evidence（reference_id 冲突时不覆盖，保证引用不可劫持）。 */
    async addEvidence(run: RunRecord, evidence: Evidence): Promise<void> {
        const record: EvidenceRecord = {
            referenceId: evidence.referenceId,
            ownerId: run.ownerId,
            tenantId: run.tenantId,
            runId: run.id,
            ...(evidence.query === undefined ? { objectId: evidence.source.id } : {}),
            evidence,
            createdAt: new Date().toISOString(),
        };
        // A reference must never be overwritten by another run or owner.
        await this.pool.query(
            "INSERT INTO assistant.evidence(reference_id,run_id,owner_id,tenant_id,record) VALUES($1,$2,$3,$4,$5) ON CONFLICT(reference_id) DO NOTHING",
            [record.referenceId, run.id, run.ownerId, run.tenantId, JSON.stringify(record)],
        );
        await this.requireEvidenceForRun(evidence.referenceId, run.id, {
            id: run.ownerId,
            tenantId: run.tenantId,
            displayName: "",
            authorizationRef: "",
            permissionScopes: [],
            authorizedObjectIds: [evidence.source.id],
        });
    }

    /** 按 referenceId 加载 Evidence 并校验 object 授权范围。 */
    private async evidence(
        referenceId: string,
        principal: VerifiedPrincipal,
    ): Promise<EvidenceRecord> {
        const [record] = await records<EvidenceRecord>(
            this.pool,
            "SELECT e.record FROM assistant.evidence e JOIN assistant.runs r ON r.id=e.run_id JOIN assistant.sessions s ON s.id=r.session_id WHERE e.reference_id=$1 AND e.owner_id=$2 AND e.tenant_id=$3 AND s.record->>'status'<>'deleted'",
            [referenceId, principal.id, principal.tenantId],
        );
        if (
            record === undefined ||
            (record.objectId !== undefined &&
                !principal.authorizedObjectIds.includes(record.objectId))
        )
            throw notFound();
        return record;
    }

    /** 设置运行MCP配置Version。 */
    async setRunMcpConfigVersion(id: string, version: string): Promise<void> {
        const result = await this.pool.query(
            "UPDATE assistant.runs SET record=jsonb_set(record,'{mcpConfigVersion}',to_jsonb($2::text)),updated_at=now() WHERE id=$1",
            [id, version],
        );
        if (!result.rowCount) throw notFound();
    }

    /** 获取证据。 */
    async getEvidence(referenceId: string, principal: VerifiedPrincipal) {
        const record = await this.evidence(referenceId, principal);
        await audit(this.pool, principal, "evidence.resolved", referenceId);
        return resolveEvidence(record);
    }

    /** 获取证据查询。 */
    async getEvidenceQuery(referenceId: string, principal: VerifiedPrincipal) {
        const record = await this.evidence(referenceId, principal);
        return { query: record.evidence.query, runId: record.runId };
    }

    /** 检查必需的证据For运行。 */
    async requireEvidenceForRun(
        referenceId: string,
        runId: string,
        principal: VerifiedPrincipal,
    ): Promise<void> {
        const record = await this.evidence(referenceId, principal);
        if (record.runId !== runId) throw notFound();
    }
}
