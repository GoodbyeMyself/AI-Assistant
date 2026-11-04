/** 运行追踪、归档与审计；本文件实现 service.ts。 */

import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { VerifiedPrincipal } from "@assistant/context";
import {
    protectSensitiveOutput,
    type TraceArchive,
    type TraceKeyInventory,
    type TraceOperationsPolicy,
    type TraceRotationPlan,
    type TraceExportDocument,
} from "@assistant/contracts";
import { ServiceError, notFound } from "../../../shared/errors.js";
import type { TraceService } from "../service.js";
import type { StoredSpan, TraceRepository } from "../persistence/repository.js";
import type { TracePayloadCodec, StoredTracePayload } from "../security/payload.js";
import type { AgentStore } from "../../session/persistence/agent-store.js";
import type { TraceArchiveStore } from "../archive/archive-store.js";
import type { TraceOperationsConfig } from "./config.js";
import type { ArchiveRecord, TraceOperationsRepository } from "./repository.js";
import { spanFingerprint } from "../governance/retention.js";

/** 提供哈希。 */
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** 提供公开归档。 */
function publicArchive({
    tenantId: _tenant,
    actorId: _actor,
    requestId: _request,
    fileHash: _file,
    ...row
}: ArchiveRecord): TraceArchive {
    void _tenant;
    void _actor;
    void _request;
    void _file;
    return row;
}
export class TraceOperationsService {
    private readonly locks = new Map<string, Promise<unknown>>();
    private timer: ReturnType<typeof setInterval> | undefined;
    private evaluation: Promise<void> | undefined;
    private lastCheckedAt: string | undefined;
    private healthy = false;
    private readonly failures = new Map<string, number>();

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly repository: TraceOperationsRepository,
        private readonly traces: TraceRepository,
        private readonly service: TraceService,
        private readonly files: TraceArchiveStore,
        private readonly codec: TracePayloadCodec,
        private readonly config: TraceOperationsConfig,
        private readonly store: AgentStore,
        private readonly now: () => number = Date.now,
    ) {}

    /** 提供locked。 */
    private async locked<T>(key: string, work: () => Promise<T>): Promise<T> {
        const result = (this.locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(work);
        this.locks.set(key, result);
        try {
            return await result;
        } finally {
            if (this.locks.get(key) === result) this.locks.delete(key);
        }
    }

    /** 提供authorize。 */
    private async authorize(
        p: VerifiedPrincipal,
        action: string,
        resource: string,
        scope?: string,
        body = false,
    ): Promise<void> {
        try {
            await this.traces.access(p.tenantId, p.id, action, resource);
        } catch {
            await this.persistenceFailure(p.tenantId);
            throw new ServiceError("AUDIT_UNAVAILABLE", "审计存储不可用。", 503);
        }
        if (
            !p.permissionScopes.includes("platform:admin") ||
            (scope && !p.permissionScopes.includes(scope)) ||
            (body && !p.permissionScopes.includes("platform:trace-content"))
        )
            throw new ServiceError("FORBIDDEN", "没有此审计操作权限。", 403);
    }

    /** 提供策略。 */
    async policy(p: VerifiedPrincipal): Promise<TraceOperationsPolicy> {
        await this.authorize(p, "trace.operations.policy", "policy");
        return {
            archiveRetentionDays: this.config.archiveRetentionDays,
            canArchive: p.permissionScopes.includes("platform:trace-archive"),
            canExport: p.permissionScopes.includes("platform:trace-export"),
            canReadContent: p.permissionScopes.includes("platform:trace-content"),
            canManageAlerts: p.permissionScopes.includes("platform:trace-alerts"),
            canRotateKeys: p.permissionScopes.includes("platform:trace-keys"),
            evaluation: {
                healthy: this.healthy,
                ...(this.lastCheckedAt ? { lastCheckedAt: this.lastCheckedAt } : {}),
            },
        };
    }

    /** 提供metrics。 */
    async metrics(params: URLSearchParams, p: VerifiedPrincipal) {
        await this.authorize(p, "trace.metrics", "metrics");
        for (const key of params.keys())
            if (!["from", "to"].includes(key) || params.getAll(key).length !== 1)
                throw new ServiceError("INVALID_INPUT", "无效的统计条件。", 400);
        const parsed = z
            .object({
                from: z.iso.datetime({ offset: true }),
                to: z.iso.datetime({ offset: true }),
            })
            .safeParse({
                from: params.get("from") ?? new Date(this.now() - 86400000).toISOString(),
                to: params.get("to") ?? new Date(this.now() + 1).toISOString(),
            });
        if (!parsed.success) throw new ServiceError("INVALID_INPUT", "无效的统计时间。", 400);
        const start = Date.parse(parsed.data.from),
            end = Date.parse(parsed.data.to);
        if (end <= start || end - start > 31 * 86400000 || end > this.now() + 60000)
            throw new ServiceError("INVALID_INPUT", "统计范围须在 31 天内。", 400);
        return this.repository.metrics(
            p.tenantId,
            new Date(start).toISOString(),
            new Date(end).toISOString(),
        );
    }

    /** 提供alerts。 */
    async alerts(p: VerifiedPrincipal) {
        await this.authorize(p, "trace.alerts.list", "alerts");
        const rows = await this.repository.alertsFor(p.tenantId);
        return {
            items: rows.slice(0, 100).map(({ tenantId, ...row }) => {
                void tenantId;
                return row;
            }),
            truncated: rows.length > 100,
        };
    }

    /** 提供acknowledge。 */
    async acknowledge(id: string, p: VerifiedPrincipal) {
        await this.authorize(p, "trace.alerts.acknowledge", id, "platform:trace-alerts");
        await this.repository.acknowledge(p.tenantId, id);
        return { status: "acknowledged" as const };
    }

    /** 提供evaluateAuthorized。 */
    async evaluateAuthorized(p: VerifiedPrincipal) {
        await this.authorize(p, "trace.alerts.evaluate", "alerts", "platform:trace-alerts");
        await this.evaluate();
        return { healthy: this.healthy };
    }

    /** 提供persistenceFailure。 */
    async persistenceFailure(tenantId: string): Promise<void> {
        this.failures.set(tenantId, this.now());
        this.healthy = false;
        try {
            await this.repository.observeAlert(
                tenantId,
                "TRACE_PERSISTENCE_FAILURE",
                "platform",
                this.now(),
                "critical",
                new Date(this.now()).toISOString(),
            );
        } catch {
            console.error("Trace persistence alert could not be stored.");
        }
    }

    /** 启动当前状态。 */
    start(): void {
        if (this.timer) return;
        this.timer = setInterval(() => {
            void this.evaluate();
        }, this.config.evaluationMs);
        this.timer.unref();
        void this.evaluate();
    }

    /** 关闭当前状态。 */
    async close(): Promise<void> {
        if (this.timer) clearInterval(this.timer);
        this.timer = undefined;
        await this.evaluation;
    }

    /** 提供evaluate。 */
    evaluate(): Promise<void> {
        if (this.evaluation) return this.evaluation;
        const task = this.evaluateNow()
            .catch(() => {
                this.healthy = false;
            })
            .finally(() => {
                if (this.evaluation === task) this.evaluation = undefined;
            });
        this.evaluation = task;
        return task;
    }

    /** 提供evaluateNow。 */
    private async evaluateNow(): Promise<void> {
        const now = this.now(),
            from = new Date(now - 300000).toISOString(),
            to = new Date(now + 1).toISOString();
        const tenants = new Set([
            ...(await this.repository.tenantIds(from)),
            ...this.failures.keys(),
        ]);
        for (const tenant of tenants) {
            const report = await this.repository.metrics(tenant, from, to);
            if (report.truncated) throw new Error("Alert group budget exceeded.");
            const active = new Set<string>();
            for (const group of report.groups) {
                const known = group.calls - group.unknown - group.interrupted;
                if (
                    known >= this.config.failureMinCalls &&
                    group.failed / known >= this.config.failureRate
                )
                    active.add(
                        await this.repository.observeAlert(
                            tenant,
                            `${group.kind.toUpperCase()}_FAILURE_RATE`,
                            group.name,
                            group.failed / known,
                            "critical",
                            to,
                        ),
                    );
                const threshold =
                    group.kind === "model" ? this.config.slowModelMs : this.config.slowToolMs;
                if (group.maxMs !== null && group.maxMs >= threshold)
                    active.add(
                        await this.repository.observeAlert(
                            tenant,
                            `${group.kind.toUpperCase()}_SLOW`,
                            group.name,
                            group.maxMs,
                            "warning",
                            to,
                        ),
                    );
            }
            const persisted = (await this.repository.alertsFor(tenant)).find(
                (a) => a.code === "TRACE_PERSISTENCE_FAILURE" && a.state !== "resolved",
            );
            const failure = this.failures.get(tenant) ?? persisted?.value;
            if (failure !== undefined && now - failure < 300000)
                active.add(
                    await this.repository.observeAlert(
                        tenant,
                        "TRACE_PERSISTENCE_FAILURE",
                        "platform",
                        failure,
                        "critical",
                        to,
                    ),
                );
            else this.failures.delete(tenant);
            await this.repository.resolveAbsent(tenant, active);
        }
        this.lastCheckedAt = new Date(now).toISOString();
        this.healthy = true;
    }

    /** 提供archives。 */
    async archives(params: URLSearchParams, p: VerifiedPrincipal) {
        await this.authorize(p, "trace.archives.list", "archives", "platform:trace-archive");
        let before: [string, string] | undefined;
        try {
            for (const key of params.keys())
                if (key !== "cursor" || params.getAll(key).length !== 1) throw new Error();
            const cursor = params.get("cursor");
            if (cursor) {
                if (cursor.length > 256) throw new Error();
                before = z
                    .tuple([z.iso.datetime(), z.string().uuid()])
                    .parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
            }
        } catch {
            throw new ServiceError("INVALID_INPUT", "无效的归档游标。", 400);
        }
        const rows = await this.repository.listArchives(p.tenantId, before),
            last = rows[9];
        return {
            items: rows.slice(0, 10).map(publicArchive),
            ...(rows.length > 10 && last
                ? {
                      nextCursor: Buffer.from(JSON.stringify([last.createdAt, last.id])).toString(
                          "base64url",
                      ),
                  }
                : {}),
        };
    }

    /** 提供绑定。 */
    private binding(tenant: string, id: string): string {
        return `${tenant}:archive:${id}`;
    }

    /** 检查必需的归档。 */
    private async requireArchive(id: string, p: VerifiedPrincipal): Promise<ArchiveRecord> {
        const row = await this.repository.archive(id, p.tenantId);
        if (!row) throw notFound();
        return row;
    }

    /** 创建归档。 */
    async createArchive(body: unknown, p: VerifiedPrincipal): Promise<TraceArchive> {
        const parsed = z
            .object({
                runId: z.string().uuid(),
                requestId: z.string().uuid(),
                includeContent: z.boolean(),
            })
            .strict()
            .safeParse(body);
        await this.authorize(
            p,
            "trace.archives.create",
            "archive",
            "platform:trace-archive",
            parsed.success && parsed.data.includeContent,
        );
        if (!parsed.success) throw new ServiceError("INVALID_INPUT", "无效的归档请求。", 400);
        if (!p.permissionScopes.includes("platform:trace-export"))
            throw new ServiceError("FORBIDDEN", "创建归档需要导出权限。", 403);
        if (!this.codec.activeKeyId)
            throw new ServiceError("TRACE_KEYS_UNAVAILABLE", "归档加密未配置。", 503);
        const row = await this.repository.reserveArchive({
            id: randomUUID(),
            runId: parsed.data.runId,
            requestId: parsed.data.requestId,
            tenantId: p.tenantId,
            actorId: p.id,
            includesContent: parsed.data.includeContent,
            status: "building",
            createdAt: new Date(this.now()).toISOString(),
            expiresAt: new Date(
                this.now() + this.config.archiveRetentionDays * 86400000,
            ).toISOString(),
        });
        if (row.runId !== parsed.data.runId || row.includesContent !== parsed.data.includeContent)
            throw new ServiceError("IDEMPOTENCY_CONFLICT", "归档请求内容不一致。", 409);
        return this.locked(`archive:${row.id}`, async () => {
            const current = await this.requireArchive(row.id, p);
            if (current.status === "ready") return publicArchive(current);
            if (
                current.status === "purged" ||
                current.status === "purging" ||
                Date.parse(current.expiresAt) <= this.now()
            )
                throw new ServiceError("ARCHIVE_EXPIRED", "归档已过期或已移除。", 410);
            try {
                const existing = await this.files.read(current.id);
                if (existing && current.digest) {
                    this.verifyArchive(existing.envelope, current);
                    current.keyId = existing.envelope.keyId;
                    current.fileHash = existing.fileHash;
                } else {
                    const document = await this.service.exportRun(
                        current.runId,
                        { includeContent: current.includesContent },
                        p,
                    );
                    const envelope = this.codec.sealDocument(
                        document,
                        this.binding(p.tenantId, current.id),
                    );
                    current.keyId = envelope.keyId;
                    current.digest = envelope.digest;
                    current.bytes = envelope.bytes;
                    await this.repository.saveArchive(current);
                    current.fileHash = await this.files.write(current.id, envelope);
                }
                await this.traces.access(
                    p.tenantId,
                    p.id,
                    "trace.archives.prepared",
                    current.id,
                    "success",
                );
                current.status = "ready";
                await this.repository.saveArchive(current);
                return publicArchive(current);
            } catch {
                current.status = "failed";
                await this.repository.saveArchive(current).catch(() => undefined);
                throw new ServiceError(
                    "ARCHIVE_FAILED",
                    "归档未完成，可用同一请求重试；未生成明文文件。",
                    503,
                );
            }
        });
    }

    /** 验证归档。 */
    private verifyArchive(envelope: StoredTracePayload, row: ArchiveRecord): TraceExportDocument {
        const value: unknown = this.codec.decode(envelope, this.binding(row.tenantId, row.id));
        const parsed = z
            .object({
                payload: z
                    .object({
                        run: z.object({ id: z.string().uuid() }),
                        includesContent: z.boolean(),
                        spans: z.array(z.unknown()),
                    })
                    .passthrough(),
                checksum: z.object({ algorithm: z.literal("sha256"), value: z.string() }),
            })
            .safeParse(value);
        if (
            !parsed.success ||
            parsed.data.payload.run.id !== row.runId ||
            parsed.data.payload.includesContent !== row.includesContent ||
            hash(value) !== row.digest ||
            // Validate the shape above, but hash the original document. Zod strips
            // unlisted nested Run fields, which would change an otherwise valid checksum.
            hash((value as { payload: unknown }).payload) !== parsed.data.checksum.value
        )
            throw new ServiceError("ARCHIVE_CHANGED", "归档完整性校验失败。", 409);
        return value as TraceExportDocument;
    }

    /** 提供归档Document。 */
    async archiveDocument(id: string, p: VerifiedPrincipal): Promise<unknown> {
        await this.authorize(p, "trace.archives.download", id, "platform:trace-archive");
        const row = await this.requireArchive(id, p);
        if (
            !p.permissionScopes.includes("platform:trace-export") ||
            (row.includesContent && !p.permissionScopes.includes("platform:trace-content"))
        )
            throw new ServiceError("FORBIDDEN", "没有此归档正文或导出权限。", 403);
        if (Date.parse(row.expiresAt) <= this.now())
            throw new ServiceError("ARCHIVE_EXPIRED", "归档已到期。", 410);
        if (row.status !== "ready")
            throw new ServiceError("ARCHIVE_UNAVAILABLE", "归档尚不可读取。", 409);
        return this.locked(`archive:${id}`, async () => {
            const row = await this.requireArchive(id, p);
            if (row.status !== "ready" || Date.parse(row.expiresAt) <= this.now())
                throw new ServiceError("ARCHIVE_EXPIRED", "归档已到期或不可读。", 410);
            const file = await this.files.read(id);
            if (!file || file.fileHash !== row.fileHash)
                throw new ServiceError("ARCHIVE_CHANGED", "归档不可用或需重新核验。", 409);
            const document = this.verifyArchive(file.envelope, row);
            // Archive authorization is independent of online session deletion, but sensitive policy still applies.
            const protectedPayload = {
                ...document.payload,
                spans: document.payload.spans.map((span) => ({
                    ...span,
                    ...("inputContent" in span
                        ? { inputContent: protectSensitiveOutput(span.inputContent) }
                        : {}),
                    ...("outputContent" in span
                        ? { outputContent: protectSensitiveOutput(span.outputContent) }
                        : {}),
                })),
            };
            const latest = await this.requireArchive(id, p);
            if (latest.status !== "ready" || Date.parse(latest.expiresAt) <= this.now())
                throw new ServiceError("ARCHIVE_EXPIRED", "归档已到期或不可读。", 410);
            await this.traces.access(
                p.tenantId,
                p.id,
                "trace.archives.download.prepared",
                id,
                "success",
            );
            if (Date.parse(latest.expiresAt) <= this.now())
                throw new ServiceError("ARCHIVE_EXPIRED", "归档已到期。", 410);
            return {
                payload: protectedPayload,
                checksum: { algorithm: "sha256", value: hash(protectedPayload) },
            };
        });
    }

    /** 提供purge归档。 */
    async purgeArchive(id: string, body: unknown, p: VerifiedPrincipal) {
        await this.authorize(p, "trace.archives.purge", id, "platform:trace-archive");
        if (
            !z
                .object({ confirm: z.literal(id) })
                .strict()
                .safeParse(body).success
        )
            throw new ServiceError("INVALID_INPUT", "确认必须绑定归档 ID。", 400);
        return this.locked(`archive:${id}`, async () => {
            const row = await this.requireArchive(id, p);
            if (row.status === "purged") return { status: "purged" as const };
            const exists = await this.files.exists(id);
            if (Date.parse(row.expiresAt) > this.now() && !(row.status === "failed" && !exists))
                throw new ServiceError("ARCHIVE_NOT_EXPIRED", "归档尚未到期，不能移除。", 409);
            row.status = "purging";
            await this.repository.saveArchive(row);
            await this.files.remove(id);
            await this.traces.access(
                p.tenantId,
                p.id,
                "trace.archives.purge.completed",
                id,
                "success",
            );
            row.status = "purged";
            await this.repository.saveArchive(row);
            return { status: "purged" as const };
        });
    }

    /** 提供键Inventory。 */
    async keyInventory(p: VerifiedPrincipal): Promise<TraceKeyInventory> {
        await this.authorize(p, "trace.keys.inventory", "keys", "platform:trace-keys");
        const live = await this.traces.liveKeyReferences(p.tenantId),
            archives = await this.repository.archiveKeyReferences(p.tenantId),
            configured = new Set(this.codec.keyIds());
        const allLive = await this.traces.liveKeyReferences(),
            allArchives = await this.repository.archiveKeyReferences();
        const globalUnknown = [...allLive, ...allArchives].some(
            ([id, count]) => count > 0 && !configured.has(id),
        );
        const ids = new Set([...configured, ...live.keys(), ...archives.keys()]);
        ids.delete("");
        let unknown = (live.get("") ?? 0) + (archives.get("") ?? 0);
        for (const id of ids)
            if (!configured.has(id)) unknown += (live.get(id) ?? 0) + (archives.get(id) ?? 0);
        return {
            activeKeyId: this.codec.activeKeyId,
            unknownReferences: unknown,
            keys: [...ids].map((id) => ({
                id,
                available: configured.has(id),
                livePayloads: live.get(id) ?? 0,
                archives: archives.get(id) ?? 0,
                canRetire:
                    configured.has(id) &&
                    id !== this.codec.activeKeyId &&
                    !(allLive.get(id) ?? 0) &&
                    !(allArchives.get(id) ?? 0) &&
                    !globalUnknown,
            })),
        };
    }

    /** 提供prepareRotation。 */
    async prepareRotation(p: VerifiedPrincipal): Promise<TraceRotationPlan> {
        await this.authorize(p, "trace.keys.preview", "keys", "platform:trace-keys");
        const active = this.codec.activeKeyId;
        if (!active) throw new ServiceError("TRACE_KEYS_UNAVAILABLE", "写入密钥未配置。", 503);
        const eligible = await this.traces.rotationCandidates(p.tenantId, active),
            spans: StoredSpan[] = [],
            id = randomUUID();
        for (const span of eligible) {
            const status = await this.store.getRunKeyRotationStatus(span.runId, p);
            if (status && ["completed", "failed", "cancelled", "interrupted"].includes(status))
                spans.push(span);
        }
        const candidates = spans.map((s) => ({
            id: s.id,
            runId: s.runId,
            fingerprint: spanFingerprint(s),
        }));
        const plan: TraceRotationPlan = {
            id,
            activeKeyId: active,
            spanCount: spans.length,
            payloadCount: spans
                .flatMap((s) => [s.input, s.output])
                .filter((v) => v?.state === "captured" && v.keyId !== active).length,
            expiresAt: new Date(this.now() + 600000).toISOString(),
            confirmationDigest: hash({ id, active, candidates, actor: p.id, tenant: p.tenantId }),
        };
        await this.repository.saveRotation({
            plan,
            tenantId: p.tenantId,
            actorId: p.id,
            candidates,
        });
        return plan;
    }

    /** 执行Rotation。 */
    async executeRotation(id: string, body: unknown, p: VerifiedPrincipal) {
        await this.authorize(p, "trace.keys.rotate", id, "platform:trace-keys");
        const parsed = z
            .object({ confirmationDigest: z.string().regex(/^[a-f0-9]{64}$/) })
            .strict()
            .safeParse(body);
        if (!parsed.success) throw new ServiceError("INVALID_INPUT", "无效的轮换确认。", 400);
        return this.locked(`rotation:${id}`, async () => {
            const job = await this.repository.rotation(id, p.tenantId, p.id);
            if (!job) throw notFound();
            if (job.plan.confirmationDigest !== parsed.data.confirmationDigest)
                throw new ServiceError("ROTATION_CHANGED", "轮换确认不匹配。", 409);
            if (job.completed !== undefined) return { rotatedSpans: job.completed };
            if (
                job.plan.activeKeyId !== this.codec.activeKeyId ||
                Date.parse(job.plan.expiresAt) <= this.now()
            )
                throw new ServiceError("ROTATION_CHANGED", "预览过期或活动密钥已变化。", 409);
            const current = await Promise.all(
                job.candidates.map((c) => this.traces.span(c.id, c.runId)),
            );
            if (
                job.after &&
                job.after.every((a) =>
                    current.some((s) => s?.id === a.id && spanFingerprint(s) === a.fingerprint),
                )
            ) {
                job.completed = job.candidates.length;
                await this.repository.saveRotation(job);
                return { rotatedSpans: job.completed };
            }
            const changes: { before: StoredSpan; after: StoredSpan }[] = [];
            for (let i = 0; i < job.candidates.length; i++) {
                const span = current[i],
                    candidate = job.candidates[i]!;
                if (!span || spanFingerprint(span) !== candidate.fingerprint)
                    throw new ServiceError("ROTATION_CHANGED", "记录已变化，请重新预览。", 409);
                const status = await this.store.getRunKeyRotationStatus(span.runId, p);
                if (
                    !status ||
                    !["completed", "failed", "cancelled", "interrupted"].includes(status)
                )
                    throw new ServiceError("ROTATION_CHANGED", "运行仍在执行，不能轮换。", 409);
                try {
                    const binding = `${p.tenantId}:${span.runId}:${span.id}`;
                    changes.push({
                        before: span,
                        after: {
                            ...span,
                            input: this.codec.reencrypt(span.input, `${binding}:input`),
                            ...(span.output
                                ? { output: this.codec.reencrypt(span.output, `${binding}:output`) }
                                : {}),
                        },
                    });
                } catch {
                    throw new ServiceError(
                        "TRACE_KEYS_UNAVAILABLE",
                        "存在无法解密或未标记密钥版本的正文，整批未轮换。",
                        409,
                    );
                }
            }
            job.after = changes.map((c) => ({
                id: c.after.id,
                fingerprint: spanFingerprint(c.after),
            }));
            await this.repository.saveRotation(job);
            const count = await this.traces.replaceRotated(p.tenantId, p.id, changes);
            job.completed = count;
            await this.repository.saveRotation(job);
            return { rotatedSpans: count };
        });
    }

    /** 提供rotate归档。 */
    async rotateArchive(id: string, p: VerifiedPrincipal) {
        await this.authorize(p, "trace.archives.rotate", id, "platform:trace-keys");
        if (!p.permissionScopes.includes("platform:trace-archive"))
            throw new ServiceError("FORBIDDEN", "需要归档管理权限。", 403);
        return this.locked(`archive:${id}`, async () => {
            const row = await this.requireArchive(id, p);
            if (
                row.status === "purged" ||
                row.status === "purging" ||
                Date.parse(row.expiresAt) <= this.now()
            )
                throw new ServiceError("ARCHIVE_EXPIRED", "归档不可轮换。", 410);
            const file = await this.files.read(id);
            if (!file) throw notFound();
            this.verifyArchive(file.envelope, row);
            const rotated = this.codec.reencrypt(file.envelope, this.binding(p.tenantId, id));
            row.fileHash = await this.files.write(id, rotated);
            row.keyId = rotated.keyId;
            row.status = "ready";
            await this.repository.saveArchive(row);
            await this.traces.access(p.tenantId, p.id, "trace.archives.rotated", id, "success");
            return publicArchive(row);
        });
    }
}
