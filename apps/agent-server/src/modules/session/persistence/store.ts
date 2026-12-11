/** 进程内 AgentStore，用于无 PostgreSQL 的本地/测试；SSE 通过 listener 推送。 */

import type { Evidence } from "@assistant/evidence";
import type { ContextSnapshot, VerifiedPrincipal } from "@assistant/context";
import {
    validateInterruptResponse,
    type SessionPageOptions,
    type AssistantEvent,
    type AssistantEventType,
    type AssistantInterrupt,
    type AssistantView,
    type ResumeRunRequest,
    type AttachmentSummary,
} from "@assistant/contracts";
import { resolveEvidence, type EvidenceRecord } from "@assistant/evidence";
import { randomUUID } from "node:crypto";

import { readSessionPage, sessionPage } from "../history/session-page.js";
import { traceSummary } from "../history/trace-summary.js";
import { restoreMessageHistory } from "../history/restore.js";
import { firstMessageTitle, isDefaultSessionTitle } from "../history/title.js";

import { ServiceError, notFound } from "../../../shared/errors.js";

export interface SessionRecord {
    readonly id: string;
    readonly ownerId: string;
    readonly tenantId: string;
    readonly threadId: string;
    title: string;
    modelId?: string;
    readonly mode: "assistant" | "standalone";
    status: "active" | "archived" | "deleted";
    readonly createdAt: string;
}
export interface RunRecord {
    readonly readOnlyEvaluation?: true;
    readonly evaluationExperimentId?: string;
    readonly attachments?: readonly AttachmentSummary[];
    readonly id: string;
    readonly sessionId: string;
    readonly ownerId: string;
    readonly tenantId: string;
    readonly contextSnapshotId: string;
    readonly clientRequestId: string;
    readonly message: string;
    readonly modelConfigVersion: string;
    status: "queued" | "running" | "interrupted" | "completed" | "failed" | "cancelled";
    errorCode?: string;
    mcpConfigVersion?: string;
    readonly resumedFromRunId?: string;
    readonly interruptId?: string;
    readonly createdAt: string;
}

export interface PendingInterruptRecord extends AssistantInterrupt {
    readonly runId: string;
    readonly sessionId: string;
    readonly ownerId: string;
    readonly tenantId: string;
    status: "pending" | "resolved" | "cancelled" | "expired";
    readonly createdAt: string;
    resolvedAt?: string;
}
export interface MessageRecord {
    readonly attachments?: readonly AttachmentSummary[];
    readonly id: string;
    readonly sessionId: string;
    readonly runId: string;
    readonly role: "user" | "assistant";
    readonly content: string;
    readonly evidenceRefs: readonly string[];
    readonly createdAt: string;
    /** Populated when listing messages; replayed from the run's `view.created` events. */
    readonly views?: readonly AssistantView[];
    readonly executionEvents?: readonly AssistantEvent[];
    readonly executionRecorded?: boolean;
    readonly runDurationMs?: number;
    readonly runStatus?: RunRecord["status"];
    readonly resumedFromRunId?: string;
}

/** 内存 Map 实现的 AgentStore，语义对齐 PostgresAgentStore。 */
export class InMemoryAgentStore {
    readonly #sessions = new Map<string, SessionRecord>();
    readonly #runs = new Map<string, RunRecord>();
    readonly #messages: MessageRecord[] = [];
    readonly #snapshots = new Map<string, ContextSnapshot>();
    readonly #events = new Map<string, AssistantEvent[]>();
    readonly #eventListeners = new Map<string, Set<(event: AssistantEvent) => void>>();
    readonly #evidence = new Map<string, EvidenceRecord>();
    readonly #idempotency = new Map<string, string>();
    readonly #activeRuns = new Map<string, string>();
    readonly #interrupts = new Map<string, PendingInterruptRecord>();

    /** 初始化实例依赖与状态。 */
    constructor(private readonly modelConfigVersion = "mock-model-config@1") {}

    /** 保存快照。 */
    saveSnapshot(snapshot: ContextSnapshot): void {
        this.#snapshots.set(snapshot.id, structuredClone(snapshot));
    }

    /** 检查必需的快照。 */
    requireSnapshot(id: string, principal: VerifiedPrincipal): ContextSnapshot {
        const value = this.#snapshots.get(id);
        if (
            value === undefined ||
            value.ownerId !== principal.id ||
            value.tenantId !== principal.tenantId
        )
            throw notFound();
        return structuredClone(value);
    }

    /** 创建会话。 */
    createSession(
        principal: VerifiedPrincipal,
        mode: SessionRecord["mode"],
        title?: string,
        modelId?: string,
    ): SessionRecord {
        const id = randomUUID();
        const record: SessionRecord = {
            id,
            ownerId: principal.id,
            tenantId: principal.tenantId,
            threadId: randomUUID(),
            title: title ?? "New conversation",
            mode,
            status: "active",
            ...(modelId === undefined ? {} : { modelId }),
            createdAt: new Date().toISOString(),
        };
        this.#sessions.set(id, record);
        return structuredClone(record);
    }

    /** 列出会话。 */
    listSessions(principal: VerifiedPrincipal, sentOnly = false): SessionRecord[] {
        const sentSessionIds = sentOnly
            ? new Set(
                  this.#messages
                      .filter((item) => item.role === "user")
                      .map((item) => item.sessionId),
              )
            : undefined;

        return [...this.#sessions.values()]
            .filter(
                (item) =>
                    item.ownerId === principal.id &&
                    item.tenantId === principal.tenantId &&
                    item.status !== "deleted" &&
                    (sentSessionIds === undefined || sentSessionIds.has(item.id)),
            )
            .sort(
                (a, b) =>
                    Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id),
            )
            .map((item) => structuredClone(item));
    }

    /** 列出会话分页。 */
    listSessionPage(
        principal: VerifiedPrincipal,
        options: SessionPageOptions = {},
        sentOnly = false,
    ) {
        const { limit, cursor } = readSessionPage(options);
        const rows = this.listSessions(principal, sentOnly)
            .filter(
                (item) =>
                    item.status === "active" &&
                    (!cursor ||
                        Date.parse(item.createdAt) < Date.parse(cursor.createdAt) ||
                        (Date.parse(item.createdAt) === Date.parse(cursor.createdAt) &&
                            item.id < cursor.id)),
            )
            .slice(0, limit + 1)
            .map((record) => ({ record, cursorTime: record.createdAt }));
        return sessionPage(rows, limit);
    }

    /** 检查必需的会话。 */
    requireSession(id: string, principal: VerifiedPrincipal): SessionRecord {
        const value = this.#sessions.get(id);
        if (
            value === undefined ||
            value.ownerId !== principal.id ||
            value.tenantId !== principal.tenantId ||
            value.status === "deleted"
        )
            throw notFound();
        return value;
    }

    /** 更新标题/归档/模型；有 active Run 或 pending interrupt 时禁止换模型。 */
    patchSession(
        id: string,
        principal: VerifiedPrincipal,
        patch: { title?: string; archived?: boolean; modelId?: string },
    ): SessionRecord {
        const session = this.requireSession(id, principal);
        if (patch.modelId !== undefined) {
            if (
                this.#activeRuns.has(id) ||
                [...this.#interrupts.values()].some(
                    (i) => i.sessionId === id && i.status === "pending",
                )
            )
                throw new ServiceError("RUN_CONFLICT", "执行或二次确认期间不能切换模型。", 409);
            session.modelId = patch.modelId;
        }
        if (patch.title !== undefined) session.title = patch.title;
        if (patch.archived !== undefined) session.status = patch.archived ? "archived" : "active";
        return structuredClone(session);
    }

    /** 该 model id 是否仍有 queued/running Run 或 pending interrupt。 */
    hasUnfinishedModelRuns(modelId: string): boolean {
        return [...this.#runs.values()].some(
            (run) =>
                run.modelConfigVersion.startsWith(modelId + "@") &&
                (["queued", "running"].includes(run.status) ||
                    [...this.#interrupts.values()].some(
                        (i) => i.runId === run.id && i.status === "pending",
                    )),
        );
    }

    /** 删除会话。 */
    deleteSession(id: string, principal: VerifiedPrincipal): void {
        this.requireSession(id, principal).status = "deleted";
    }

    /** 创建运行。 */
    createRun(input: {
        readOnlyEvaluation?: true;
        evaluationExperimentId?: string;
        attachments?: readonly AttachmentSummary[];
        principal: VerifiedPrincipal;
        sessionId: string;
        contextSnapshotId: string;
        clientRequestId: string;
        message: string;
        modelConfigVersion?: string;
        expectedModelId?: string;
    }): { run: RunRecord; created: boolean } {
        const session = this.requireSession(input.sessionId, input.principal);
        if (
            input.expectedModelId !== undefined &&
            input.expectedModelId !== (session.modelId ?? "")
        )
            throw new ServiceError(
                "MODEL_CONFIGURATION_CONFLICT",
                "会话模型已变化，请刷新后重试。",
                409,
            );
        if (session.status !== "active")
            throw new ServiceError("SESSION_NOT_ACTIVE", "Session is not active.", 409);
        this.requireSnapshot(input.contextSnapshotId, input.principal);
        if (
            [...this.#interrupts.values()].some(
                (interrupt) => interrupt.sessionId === session.id && interrupt.status === "pending",
            )
        )
            throw new ServiceError(
                "INTERRUPT_RESUME_REQUIRED",
                "The pending interrupt must be resolved before starting another run.",
                409,
            );
        const key = `${session.id}:${input.clientRequestId}`;
        const existingId = this.#idempotency.get(key);
        if (existingId !== undefined)
            return { run: structuredClone(this.#runs.get(existingId)!), created: false };
        if (this.#activeRuns.has(session.id))
            throw new ServiceError("RUN_CONFLICT", "The session already has an active run.", 409);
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
        if (
            isDefaultSessionTitle(session.title) &&
            !this.#messages.some(
                (message) => message.sessionId === session.id && message.role === "user",
            )
        ) {
            session.title = firstMessageTitle(input.message) ?? session.title;
        }
        this.#runs.set(run.id, run);
        this.#idempotency.set(key, run.id);
        this.#activeRuns.set(session.id, run.id);
        this.#messages.push({
            id: randomUUID(),
            sessionId: session.id,
            runId: run.id,
            role: "user",
            content: run.message,
            ...(run.attachments?.length ? { attachments: run.attachments } : {}),
            evidenceRefs: [],
            createdAt: new Date().toISOString(),
        });
        return { run: structuredClone(run), created: true };
    }

    /** 获取运行追踪摘要。 */
    getRunTraceSummary(id: string, principal: VerifiedPrincipal) {
        const administrator = principal.permissionScopes.includes("platform:admin");
        const run = this.#runs.get(id);
        const session = run ? this.#sessions.get(run.sessionId) : undefined;
        if (
            !run ||
            !session ||
            run.tenantId !== principal.tenantId ||
            session.tenantId !== run.tenantId ||
            session.ownerId !== run.ownerId ||
            (!administrator && (run.ownerId !== principal.id || session.status === "deleted"))
        )
            throw notFound();
        return traceSummary(run, session.title, session.status);
    }

    /** Internal retention metadata lookup; includes deleted sessions, never returns content. */
    getRunRetentionStatus(
        id: string,
        principal: VerifiedPrincipal,
    ): RunRecord["status"] | undefined {
        if (!principal.permissionScopes.includes("platform:admin"))
            throw new ServiceError("FORBIDDEN", "Retention permission required.", 403);
        const run = this.#runs.get(id);
        return run?.tenantId === principal.tenantId ? run.status : undefined;
    }

    /** 获取运行键Rotation状态。 */
    getRunKeyRotationStatus(
        id: string,
        principal: VerifiedPrincipal,
    ): RunRecord["status"] | undefined {
        if (!principal.permissionScopes.includes("platform:admin"))
            throw new ServiceError("FORBIDDEN", "Key management permission required.", 403);
        const run = this.#runs.get(id);
        return run?.tenantId === principal.tenantId ? run.status : undefined;
    }

    /** 检查必需的运行。 */
    requireRun(id: string, principal: VerifiedPrincipal): RunRecord {
        const value = this.#runs.get(id);
        if (
            value === undefined ||
            value.ownerId !== principal.id ||
            value.tenantId !== principal.tenantId
        )
            throw notFound();
        return value;
    }

    /** 判断是否包含附件引用。 */
    hasAttachmentReference(id: string): boolean {
        return [...this.#runs.values()].some((run) =>
            run.attachments?.some((attachment) => attachment.id === id),
        );
    }

    /** 设置运行状态。 */
    setRunStatus(id: string, status: RunRecord["status"], errorCode?: string): void {
        const run = this.#runs.get(id);
        if (run === undefined) throw notFound();
        // 与 PostgreSQL 存储一致，迟到的启动或回调不能重开已结束的 Run。
        if (
            ["interrupted", "completed", "failed", "cancelled"].includes(run.status) &&
            run.status !== status
        )
            return;
        run.status = status;
        if (errorCode !== undefined) run.errorCode = errorCode;
        if (["interrupted", "completed", "failed", "cancelled"].includes(status))
            this.#activeRuns.delete(run.sessionId);
    }

    /** 注册中断。 */
    registerInterrupts(runId: string, interrupts: readonly AssistantInterrupt[]): void {
        const run = this.#runs.get(runId);
        if (run === undefined) throw notFound();
        for (const interrupt of interrupts) {
            const key = `${runId}:${interrupt.id}`;
            if (this.#interrupts.has(key))
                throw new ServiceError("INTERRUPT_CONFLICT", "Interrupt already exists.", 409);
            this.#interrupts.set(key, {
                ...structuredClone(interrupt),
                runId,
                sessionId: run.sessionId,
                ownerId: run.ownerId,
                tenantId: run.tenantId,
                status: "pending",
                createdAt: new Date().toISOString(),
            });
        }
    }

    /** 结束运行。 */
    finishRun(
        id: string,
        status: "interrupted" | "completed" | "failed" | "cancelled",
        data: Record<string, unknown>,
        errorCode?: string,
        ..._learning: [enabled?: boolean]
    ): void {
        // 只有 PostgreSQL 存储拥有持久学习队列。
        void _learning;
        const run = this.#runs.get(id);
        if (run === undefined) throw notFound();
        if (["interrupted", "completed", "failed", "cancelled"].includes(run.status)) return;
        this.setRunStatus(id, status, errorCode);
        this.appendEvent(id, `run.${status}`, data);
    }

    /** 检查必需的中断。 */
    requireInterrupt(
        runId: string,
        interruptId: string,
        principal: VerifiedPrincipal,
    ): PendingInterruptRecord {
        this.requireRun(runId, principal);
        const value = this.#interrupts.get(`${runId}:${interruptId}`);
        if (
            value === undefined ||
            value.ownerId !== principal.id ||
            value.tenantId !== principal.tenantId
        )
            throw notFound();
        return value;
    }

    /** 查找待处理中断。 */
    findPendingInterrupt(
        sessionId: string,
        interruptId: string,
        principal: VerifiedPrincipal,
    ): PendingInterruptRecord {
        this.requireSession(sessionId, principal);
        const candidates = [...this.#interrupts.values()].filter(
            (item) => item.sessionId === sessionId && item.id === interruptId,
        );
        const value = candidates.find((item) => item.status === "pending") ?? candidates.at(-1);
        if (
            value === undefined ||
            value.ownerId !== principal.id ||
            value.tenantId !== principal.tenantId
        )
            throw notFound();
        return value;
    }

    /** 创建恢复运行。 */
    createResumeRun(input: {
        principal: VerifiedPrincipal;
        interruptedRunId: string;
        response: ResumeRunRequest;
    }): { run: RunRecord; interruptedRun: RunRecord; created: boolean } {
        const interruptedRun = this.requireRun(input.interruptedRunId, input.principal);
        const key = `${interruptedRun.sessionId}:resume:${input.response.clientRequestId}`;
        const existingId = this.#idempotency.get(key);
        if (existingId !== undefined)
            return {
                run: structuredClone(this.#runs.get(existingId)!),
                interruptedRun: structuredClone(interruptedRun),
                created: false,
            };

        const interrupt = this.requireInterrupt(
            interruptedRun.id,
            input.response.interruptId,
            input.principal,
        );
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
        ) {
            throw new ServiceError("INTERRUPT_EXPIRED", "Interrupt has expired.", 409);
        }
        const session = this.requireSession(interruptedRun.sessionId, input.principal);
        if (session.status !== "active")
            throw new ServiceError("SESSION_NOT_ACTIVE", "Session is not active.", 409);
        if (this.#activeRuns.has(session.id))
            throw new ServiceError("RUN_CONFLICT", "The session already has an active run.", 409);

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
        this.#runs.set(run.id, run);
        this.#idempotency.set(key, run.id);
        this.#activeRuns.set(session.id, run.id);
        interrupt.status = input.response.status;
        interrupt.resolvedAt = new Date().toISOString();
        return {
            run: structuredClone(run),
            interruptedRun: structuredClone(interruptedRun),
            created: true,
        };
    }

    /** 追加助手/用户消息到内存列表。 */
    addMessage(record: Omit<MessageRecord, "id" | "createdAt">): MessageRecord {
        const message = { ...record, id: randomUUID(), createdAt: new Date().toISOString() };
        this.#messages.push(message);
        return structuredClone(message);
    }

    /** 列出消息。 */
    listMessages(sessionId: string, principal: VerifiedPrincipal): MessageRecord[] {
        this.requireSession(sessionId, principal);
        const runs = [...this.#runs.values()].filter((run) => run.sessionId === sessionId);
        return restoreMessageHistory(
            structuredClone(this.#messages.filter((item) => item.sessionId === sessionId)),
            runs,
            runs.flatMap((run) => this.#events.get(run.id) ?? []),
        );
    }

    /** 按 Run 读取一页完整消息，恢复时保留跨页延续关系。 */
    listMessagePage(sessionId: string, principal: VerifiedPrincipal, options: SessionPageOptions) {
        this.requireSession(sessionId, principal);
        const { limit, cursor } = readSessionPage(options);
        const runs = [...this.#runs.values()].filter((run) => run.sessionId === sessionId);
        const rows = runs
            .filter((run) => {
                if (!cursor) return true;
                const time = Date.parse(run.createdAt) - Date.parse(cursor.createdAt);
                return time < 0 || (time === 0 && run.id < cursor.id);
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
            .slice(0, limit + 1);
        const page = sessionPage(
            rows.map((record) => ({ record, cursorTime: record.createdAt })),
            limit,
        );
        const selected = page.items.reverse();
        const ids = new Set(selected.map((run) => run.id));
        return {
            ...page,
            items: restoreMessageHistory(
                structuredClone(this.#messages.filter((message) => ids.has(message.runId))),
                selected,
                selected.flatMap((run) => this.#events.get(run.id) ?? []),
                runs,
            ),
        };
    }

    /** 列出待处理中断。 */
    listPendingInterrupts(
        sessionId: string,
        principal: VerifiedPrincipal,
    ): PendingInterruptRecord[] {
        this.requireSession(sessionId, principal);
        return [...this.#interrupts.values()]
            .filter((item) => item.sessionId === sessionId && item.status === "pending")
            .map((item) => structuredClone(item));
    }

    /** 追加事件。 */
    appendEvent(
        runId: string,
        type: AssistantEventType,
        data: Record<string, unknown>,
    ): AssistantEvent {
        const run = this.#runs.get(runId);
        if (run === undefined) throw notFound();
        const events = this.#events.get(runId) ?? [];
        const sequence = events.length + 1;
        const event: AssistantEvent = {
            schemaVersion: "1",
            eventId: `${run.id}:${sequence}`,
            sequence,
            sessionId: run.sessionId,
            runId,
            timestamp: new Date().toISOString(),
            type,
            data,
        };
        events.push(event);
        this.#events.set(runId, events);
        for (const listener of this.#eventListeners.get(runId) ?? [])
            listener(structuredClone(event));
        return structuredClone(event);
    }

    /** 列出事件。 */
    listEvents(
        runId: string,
        principal: VerifiedPrincipal,
        afterEventId?: string,
    ): AssistantEvent[] {
        this.requireRun(runId, principal);
        const events = this.#events.get(runId) ?? [];
        if (afterEventId === undefined) return structuredClone(events);
        const index = events.findIndex((item) => item.eventId === afterEventId);
        if (index < 0)
            throw new ServiceError("EVENT_CURSOR_EXPIRED", "Event cursor is unavailable.", 409);
        return structuredClone(events.slice(index + 1));
    }

    /** 先回放已有 events，再通过 listener 等待 appendEvent 直至 Run 终态。 */
    async *streamEvents(
        runId: string,
        principal: VerifiedPrincipal,
        afterEventId?: string,
    ): AsyncGenerator<AssistantEvent> {
        this.requireRun(runId, principal);
        const queue: AssistantEvent[] = [];
        let wake: (() => void) | undefined;

        /** appendEvent 时唤醒 streamEvents 等待循环。 */
        const listener = (event: AssistantEvent) => {
            queue.push(event);
            wake?.();
        };
        const listeners =
            this.#eventListeners.get(runId) ?? new Set<(event: AssistantEvent) => void>();
        listeners.add(listener);
        this.#eventListeners.set(runId, listeners);
        try {
            let lastSequence = 0;
            for (const event of this.listEvents(runId, principal, afterEventId)) {
                lastSequence = event.sequence;
                yield event;
            }
            if (afterEventId !== undefined && lastSequence === 0) {
                const all = this.listEvents(runId, principal);
                lastSequence = all.find((event) => event.eventId === afterEventId)?.sequence ?? 0;
            }
            while (true) {
                const run = this.requireRun(runId, principal);
                while (queue.length > 0) {
                    const event = queue.shift()!;
                    if (event.sequence <= lastSequence) continue;
                    lastSequence = event.sequence;
                    yield event;
                }
                if (["interrupted", "completed", "failed", "cancelled"].includes(run.status))
                    return;
                await new Promise<void>((resolve) => {
                    wake = resolve;
                });
                wake = undefined;
            }
        } finally {
            listeners.delete(listener);
            if (listeners.size === 0) this.#eventListeners.delete(runId);
        }
    }

    /** 按 referenceId 写入 Evidence Map（内存无 ON CONFLICT，单进程假设）。 */
    addEvidence(run: RunRecord, evidence: Evidence): void {
        this.#evidence.set(evidence.referenceId, {
            referenceId: evidence.referenceId,
            ownerId: run.ownerId,
            tenantId: run.tenantId,
            runId: run.id,
            ...(evidence.query === undefined ? { objectId: evidence.source.id } : {}),
            evidence: structuredClone(evidence),
            createdAt: new Date().toISOString(),
        });
    }

    /** 设置运行MCP配置Version。 */
    setRunMcpConfigVersion(id: string, version: string): void {
        const run = this.#runs.get(id);
        if (!run) throw notFound();
        run.mcpConfigVersion = version;
    }

    /** 获取证据。 */
    getEvidence(referenceId: string, principal: VerifiedPrincipal) {
        const record = this.#evidence.get(referenceId);
        if (
            record === undefined ||
            record.ownerId !== principal.id ||
            record.tenantId !== principal.tenantId ||
            (record.objectId !== undefined &&
                !principal.authorizedObjectIds.includes(record.objectId))
        )
            throw notFound();
        const run = this.requireRun(record.runId, principal);
        this.requireSession(run.sessionId, principal);
        return resolveEvidence(record);
    }

    /** 获取证据查询。 */
    getEvidenceQuery(referenceId: string, principal: VerifiedPrincipal) {
        this.getEvidence(referenceId, principal);
        const record = this.#evidence.get(referenceId)!;
        return { query: record.evidence.query, runId: record.runId };
    }

    /** 检查必需的证据For运行。 */
    requireEvidenceForRun(referenceId: string, runId: string, principal: VerifiedPrincipal): void {
        const record = this.#evidence.get(referenceId);
        if (
            record === undefined ||
            record.runId !== runId ||
            record.ownerId !== principal.id ||
            record.tenantId !== principal.tenantId ||
            (record.objectId !== undefined &&
                !principal.authorizedObjectIds.includes(record.objectId))
        )
            throw notFound();
    }
}
