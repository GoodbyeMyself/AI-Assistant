/** Trace 查询 API：Run 列表/步骤、加密正文读取、保留期清理与导出。 */

import type { VerifiedPrincipal } from "@assistant/context";
import { protectSensitiveOutput } from "@assistant/contracts";
import type {
    RunTraceDetail,
    RunTracePage,
    RunTraceSpan,
    RunTraceSummary,
} from "@assistant/contracts";
import { z } from "zod";
import { createHash } from "node:crypto";
import type {
    TraceGovernancePolicy,
    TraceCleanupPlan,
    TraceCleanupResult,
    TraceExportDocument,
} from "@assistant/contracts";
import {
    DEFAULT_TRACE_RETENTION_DAYS,
    retentionDaysSchema,
    payloadExpired,
    retentionInfo,
    traceCutoff,
    TRACE_CLEANUP_BATCH,
    TRACE_EXPORT_MAX_BYTES,
    TRACE_EXPORT_MAX_SPANS,
} from "./governance/retention.js";
import type { AgentStore } from "../session/persistence/agent-store.js";
import type { RunRecord } from "../session/persistence/store.js";
import { ServiceError, notFound } from "../../shared/errors.js";
import { TraceCollector } from "./collection/collector.js";
import { payloadInfo, type TracePayloadCodec } from "./security/payload.js";
import type { TraceRepository, TraceRoot } from "./persistence/repository.js";

export class TraceService {
    /** 初始化实例依赖与状态。 */
    constructor(
        readonly repository: TraceRepository,
        private readonly codec: TracePayloadCodec,
        private readonly store: AgentStore,
        private readonly retentionDays = DEFAULT_TRACE_RETENTION_DAYS,
        private readonly now: () => number = Date.now,
    ) {
        retentionDaysSchema.parse(retentionDays);
    }

    /** 为 Run 注册 trace 根并返回写入 span 的 TraceCollector。 */
    async begin(run: RunRecord): Promise<TraceCollector> {
        await this.repository.startRun(run);
        return new TraceCollector(this.repository, this.codec, run.id, run.tenantId);
    }

    /** 写审计后再校验 list/detail 或 platform:admin 正文类权限。 */
    private async authorize(
        principal: VerifiedPrincipal,
        action: string,
        resource: string,
    ): Promise<void> {
        // Record attempts before reading. An audit write failure prevents disclosure.
        await this.repository.access(principal.tenantId, principal.id, action, resource);
        if (
            !["trace.list", "trace.detail", "trace.policy"].includes(action) &&
            !principal.permissionScopes.includes("platform:admin")
        )
            throw new ServiceError("FORBIDDEN", "没有运行审计权限或审计正文权限。", 403);
    }

    /** 加载 Run 并 enforce 租户/owner 与会话未删除边界。 */
    private async current(id: string, principal: VerifiedPrincipal): Promise<RunRecord> {
        const root = await this.repository.root(id);
        if (!root || root.run.tenantId !== principal.tenantId) throw notFound();
        if (
            !principal.permissionScopes.includes("platform:admin") &&
            root.run.ownerId !== principal.id
        )
            throw notFound();
        // Explicit tenant audit authorization above; still enforce the owner's session deletion boundary.
        const owner = { ...principal, id: root.run.ownerId };
        await this.store.requireSession(root.run.sessionId, owner);
        return this.store.requireRun(id, owner);
    }

    /** 列出当前状态。 */
    async list(params: URLSearchParams, principal: VerifiedPrincipal): Promise<RunTracePage> {
        await this.authorize(principal, "trace.list", "runs");
        for (const key of params.keys()) {
            if (
                !["cursor", "sessionId", "sessionName", "groupBy", "includeTotal"].includes(key) ||
                params.getAll(key).length !== 1
            )
                throw new ServiceError("INVALID_INPUT", "无效的查询条件。", 400);
        }
        let cursor: [string, string] | undefined;
        try {
            const raw = params.get("cursor");
            if (raw) {
                if (raw.length > 256) throw new Error();
                cursor = z
                    .tuple([z.iso.datetime(), z.string().uuid()])
                    .parse(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")));
            }
            if (params.has("groupBy")) z.literal("session").parse(params.get("groupBy"));
            if (params.has("sessionId")) z.string().uuid().parse(params.get("sessionId"));
            if (params.has("includeTotal")) z.literal("true").parse(params.get("includeTotal"));
        } catch {
            throw new ServiceError("INVALID_INPUT", "无效的查询条件。", 400);
        }
        const keyword = params.get("sessionName")?.trim().toLowerCase();
        if (keyword && keyword.length > 200)
            return { items: [], ...(params.has("includeTotal") ? { total: 0 } : {}) };
        const getVisibleSummary = async (runId: string) => {
            try {
                return await this.store.getRunTraceSummary(runId, principal);
            } catch (error) {
                if (error instanceof ServiceError && error.status === 404) return undefined;
                throw error;
            }
        };
        const { rows, total } = await this.repository.list(
            principal.tenantId,
            cursor,
            params.get("sessionId") ?? undefined,
            principal.permissionScopes.includes("platform:admin") ? undefined : principal.id,
            params.get("groupBy") === "session",
            params.get("includeTotal") === "true"
                ? async (runId) => Boolean(await getVisibleSummary(runId))
                : undefined,
            keyword
                ? {
                      keyword,
                      matches: async (runId) =>
                          Boolean(
                              (await getVisibleSummary(runId))?.sessionTitle
                                  .toLowerCase()
                                  .includes(keyword),
                          ),
                  }
                : undefined,
        );
        const items: RunTraceSummary[] = [];
        for (const row of rows.slice(0, 10)) {
            try {
                items.push(await this.store.getRunTraceSummary(row.run.id, principal));
            } catch (error) {
                if (!(error instanceof ServiceError) || error.status !== 404) throw error;
            }
        }
        const last = rows[9]?.run;
        return {
            items,
            ...(total === undefined ? {} : { total }),
            ...(rows.length > 10 && last
                ? {
                      nextCursor: Buffer.from(JSON.stringify([last.createdAt, last.id])).toString(
                          "base64url",
                      ),
                  }
                : {}),
        };
    }

    /** 分页返回 Run 步骤元数据（不含加密正文，含保留期 state 投影）。 */
    async detail(
        id: string,
        cursor: string | null,
        principal: VerifiedPrincipal,
    ): Promise<RunTraceDetail> {
        await this.authorize(principal, "trace.detail", id);
        const run = await this.current(id, principal);
        const offset = cursor === null ? 0 : Number(cursor);
        if (
            (cursor !== null && !/^\d{1,6}$/.test(cursor)) ||
            !Number.isSafeInteger(offset) ||
            offset > 100_000
        )
            throw new ServiceError("INVALID_INPUT", "无效的步骤游标。", 400);
        const rows = await this.repository.listSpans(id, offset);
        const cutoff = traceCutoff(this.now(), this.retentionDays);
        const spans: RunTraceSpan[] = rows.slice(0, 100).map((record) => {
            const { input, output, ...span } = record;
            const expired = payloadExpired(record, run.status, cutoff);
            return {
                ...span,
                input: retentionInfo(payloadInfo(input), expired),
                ...(output ? { output: retentionInfo(payloadInfo(output), expired) } : {}),
            };
        });
        const runSummary = await this.store.getRunTraceSummary(id, principal);
        await this.current(id, principal);
        return {
            run: runSummary,
            spans,
            canReadContent: principal.permissionScopes.includes("platform:admin"),
            ...(rows.length > 100 ? { nextCursor: String(offset + 100) } : {}),
        };
    }

    /** 管理员解密 span 单侧 payload，过期或密钥不可用则拒绝。 */
    async content(
        runId: string,
        spanId: string,
        side: "input" | "output",
        principal: VerifiedPrincipal,
    ) {
        await this.authorize(principal, "trace.content", `${runId}:${spanId}:${side}`);
        const run = await this.current(runId, principal);
        const span = await this.repository.span(spanId, runId);
        const payload = span?.[side];
        if (!payload) throw notFound();
        if (span && payloadExpired(span, run.status, traceCutoff(this.now(), this.retentionDays)))
            throw new ServiceError("TRACE_CONTENT_EXPIRED", "正文已超过保留期。", 410);
        let value: unknown;
        try {
            value = protectSensitiveOutput(
                this.codec.decode(payload, `${principal.tenantId}:${runId}:${spanId}:${side}`),
            );
        } catch {
            throw new ServiceError(
                "TRACE_CONTENT_UNAVAILABLE",
                "正文未采集、已阻断、超限或加密密钥不可用。",
                409,
            );
        }
        await this.current(runId, principal);
        if (span && payloadExpired(span, run.status, traceCutoff(this.now(), this.retentionDays)))
            throw new ServiceError("TRACE_CONTENT_EXPIRED", "正文已超过保留期。", 410);
        return { value, policyVersion: payload.policyVersion, digest: payload.digest };
    }

    /** 返回当前部署的 payload 保留天数与管理员能力开关。 */
    async governancePolicy(principal: VerifiedPrincipal): Promise<TraceGovernancePolicy> {
        await this.authorize(principal, "trace.policy", "policy");
        return {
            payloadRetentionDays: this.retentionDays,
            cleanupBatchSize: TRACE_CLEANUP_BATCH,
            canExport: principal.permissionScopes.includes("platform:admin"),
            canReadContent: principal.permissionScopes.includes("platform:admin"),
            canCleanup: principal.permissionScopes.includes("platform:admin"),
        };
    }

    /** 供 cleanup 判断 Run 是否已达可清理 payload 的终态。 */
    private async retentionRunStatus(
        root: TraceRoot,
        principal: VerifiedPrincipal,
    ): Promise<string | undefined> {
        if (root.run.tenantId !== principal.tenantId) return undefined;
        return this.store.getRunRetentionStatus(root.run.id, principal);
    }

    /** 管理员预览保留期外 captured payload 清理计划。 */
    async previewCleanup(principal: VerifiedPrincipal): Promise<TraceCleanupPlan> {
        await this.authorize(principal, "trace.cleanup.preview", "payloads");
        const now = this.now();
        return this.repository.prepareCleanup(
            principal.tenantId,
            principal.id,
            this.retentionDays,
            traceCutoff(now, this.retentionDays),
            now,
            (root) => this.retentionRunStatus(root, principal),
        );
    }

    /** 执行Cleanup。 */
    async executeCleanup(
        id: string,
        body: unknown,
        principal: VerifiedPrincipal,
    ): Promise<TraceCleanupResult> {
        await this.authorize(principal, "trace.cleanup.execute", id);
        const parsed = z
            .object({ confirmationDigest: z.string().regex(/^[a-f0-9]{64}$/) })
            .strict()
            .safeParse(body);
        if (!parsed.success) throw new ServiceError("INVALID_INPUT", "无效的清理确认。", 400);
        return this.repository.executeCleanup(
            id,
            parsed.data.confirmationDigest,
            principal.tenantId,
            principal.id,
            this.retentionDays,
            this.now,
            (root) => this.retentionRunStatus(root, principal),
        );
    }

    /** 导出 Run trace 文档（可选含正文），带 checksum 与并发状态复检。 */
    async exportRun(
        id: string,
        body: unknown,
        principal: VerifiedPrincipal,
    ): Promise<TraceExportDocument> {
        const parsed = z.object({ includeContent: z.boolean() }).strict().safeParse(body);
        await this.authorize(principal, "trace.export", id);
        if (!parsed.success) throw new ServiceError("INVALID_INPUT", "请选择是否包含正文。", 400);
        const run = await this.current(id, principal);
        if (run.status === "running" || run.status === "queued")
            throw new ServiceError("TRACE_NOT_READY", "运行尚未结束，请稍后导出。", 409);
        const records = await this.repository.exportSpans(id, parsed.data.includeContent);
        if (records.length > TRACE_EXPORT_MAX_SPANS)
            throw new ServiceError(
                "TRACE_EXPORT_TOO_LARGE",
                "运行步骤超过导出上限，本次未导出。",
                413,
            );
        if (records.some((span) => span.status === "running"))
            throw new ServiceError("TRACE_NOT_READY", "调用步骤尚未结束，请稍后导出。", 409);
        const exportedAt = new Date(this.now()).toISOString(),
            cutoff = traceCutoff(this.now(), this.retentionDays);
        const spans: TraceExportDocument["payload"]["spans"] = records.map((record) => {
            const { input, output, ...span } = record;
            const expired = payloadExpired(record, run.status, cutoff);
            const result: TraceExportDocument["payload"]["spans"][number] = {
                ...span,
                input: retentionInfo(payloadInfo(input), expired),
                ...(output ? { output: retentionInfo(payloadInfo(output), expired) } : {}),
            };
            if (parsed.data.includeContent && !expired) {
                for (const side of ["input", "output"] as const) {
                    const payload = record[side];
                    if (payload?.state !== "captured") continue;
                    try {
                        const value = protectSensitiveOutput(
                            this.codec.decode(
                                payload,
                                `${principal.tenantId}:${id}:${span.id}:${side}`,
                            ),
                        );
                        if (side === "input") result.inputContent = value;
                        else result.outputContent = value;
                    } catch {
                        throw new ServiceError(
                            "TRACE_CONTENT_UNAVAILABLE",
                            "部分正文无法安全读取，本次未导出。",
                            409,
                        );
                    }
                }
            }
            return result;
        });
        const payload: TraceExportDocument["payload"] = {
            formatVersion: "1",
            exportedAt,
            includesContent: parsed.data.includeContent,
            run: await this.store.getRunTraceSummary(id, principal),
            spans,
        };
        const serialized = JSON.stringify(payload);
        if (Buffer.byteLength(serialized) > TRACE_EXPORT_MAX_BYTES)
            throw new ServiceError("TRACE_EXPORT_TOO_LARGE", "导出超过大小上限，本次未导出。", 413);
        const current = await this.current(id, principal);
        if (current.status !== run.status)
            throw new ServiceError("TRACE_CHANGED", "运行状态已变化，请重新导出。", 409);
        const digest = createHash("sha256").update(serialized).digest("hex");
        await this.repository.access(
            principal.tenantId,
            principal.id,
            "trace.export.prepared",
            `${id}:${digest}`,
            "success",
        );
        await this.current(id, principal);
        if (
            parsed.data.includeContent &&
            records.some(
                (record) =>
                    !payloadExpired(record, run.status, cutoff) &&
                    payloadExpired(
                        record,
                        run.status,
                        traceCutoff(this.now(), this.retentionDays),
                    ) &&
                    (record.input.state === "captured" || record.output?.state === "captured"),
            )
        )
            throw new ServiceError("TRACE_CHANGED", "部分正文已到期，请重新导出。", 409);
        return { payload, checksum: { algorithm: "sha256", value: digest } };
    }
}
