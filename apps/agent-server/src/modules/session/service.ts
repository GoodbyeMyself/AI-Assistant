/** 会话与 Run 的创建、恢复、Evidence 解析及 Runner 调度入口。 */

import type { ContextUsageDto } from "@assistant/contracts";
import type { ContextSnapshot, VerifiedPrincipal } from "@assistant/context";
import {
    createRunRequestSchema,
    createSessionRequestSchema,
    patchSessionRequestSchema,
    resumeRunRequestSchema,
    assertSensitiveInputSafe,
    protectSensitiveOutput,
    SensitiveDataError,
    SENSITIVE_POLICY_VERSION,
} from "@assistant/contracts";

import type { ModelService } from "../model/model-service.js";
import type { ScopedModelService } from "../model/scoped-model-service.js";
import type { ContextService } from "../context/context-service.js";
import { ServiceError } from "../../shared/errors.js";
import type { AgentRunner } from "./execution/runner.js";
import type { AttachmentService } from "../attachments/service.js";
import type { AgentStore } from "./persistence/agent-store.js";
import type { McpEvidenceQuery } from "@assistant/evidence";
import { digestMcpResult } from "@assistant/mcp-client-runtime";

/** 解析 API 契约；失败统一为 INVALID_INPUT。 */
function parseOrThrow<T>(
    schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
    value: unknown,
): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success)
        throw new ServiceError("INVALID_INPUT", "Request does not satisfy the API contract.", 400);
    return parsed.data;
}

/** 检查必需的安全输入。 */
function requireSafeInput(value: unknown): void {
    try {
        assertSensitiveInputSafe(value);
    } catch (error) {
        if (!(error instanceof SensitiveDataError)) throw error;
        throw new ServiceError(
            "SENSITIVE_INPUT_BLOCKED",
            "输入包含敏感信息，请在原业务页面处理，不要在助手中填写明文。",
            400,
        );
    }
}

export class AgentService {
    contextUsage?: (sessionId: string, principal: VerifiedPrincipal) => Promise<ContextUsageDto>;

    admission:
        | ((
              principal: VerifiedPrincipal,
              modelVersion?: string,
          ) => Promise<{ release: () => void; started: (runId: string) => void }>)
        | undefined;

    /** 在 Security 准入 lease 内创建 Run 并启动 Runner；未真正开跑时释放 lease。 */
    private async admitted<T extends { run: { id: string }; created: boolean }>(
        principal: VerifiedPrincipal,
        create: () => T | Promise<T>,
        start: (result: T) => void,
        modelVersion?: string,
    ): Promise<T> {
        const admission = await this.admission?.(principal, modelVersion);
        let running = false;
        try {
            const result = await create();
            if (result.created) {
                admission?.started(result.run.id);
                start(result);
                running = true;
                if (admission)
                    void this.runner
                        .wait(result.run.id)
                        .finally(() => admission.release())
                        .catch(() => undefined);
            }
            return result;
        } finally {
            if (!running) admission?.release();
        }
    }

    /** 初始化实例依赖与状态。 */
    constructor(
        readonly store: AgentStore,
        private readonly contexts: ContextService,
        readonly runner: AgentRunner,
        readonly runtimeInfo: {
            readonly models: readonly Record<string, unknown>[];
            readonly mcpServers: readonly Record<string, unknown>[];
            readonly mcpTools: readonly Record<string, unknown>[];
            readonly platformExtensions: readonly Record<string, unknown>[];
        } = { models: [], mcpServers: [], mcpTools: [], platformExtensions: [] },
        private readonly readEvidence?: (
            query: McpEvidenceQuery,
            principal: VerifiedPrincipal,
            context?: { sessionId: string; runId: string; referenceId: string },
        ) => Promise<Record<string, unknown>>,
        readonly models?: ModelService | ScopedModelService,
        readonly attachments?: AttachmentService,
    ) {}

    /** 解析证据。 */
    async resolveEvidence(referenceId: string, principal: VerifiedPrincipal) {
        const evidence = await this.store.getEvidence(referenceId, principal);
        const { query, runId } = await this.store.getEvidenceQuery(referenceId, principal);
        if (!query) return protectSensitiveOutput(evidence) as typeof evidence;
        if (
            query.sensitivePolicyVersion !== undefined &&
            query.sensitivePolicyVersion !== SENSITIVE_POLICY_VERSION
        )
            throw new ServiceError("EVIDENCE_CHANGED", "来源的脱敏策略已变化，请重新查询。", 409);
        if (!this.readEvidence)
            throw new ServiceError("EVIDENCE_UNAVAILABLE", "Evidence cannot be reauthorized.", 403);
        let result: Record<string, unknown>;
        try {
            const run = await this.store.requireRun(runId, principal);
            result = await this.readEvidence(query, principal, {
                runId,
                sessionId: run.sessionId,
                referenceId,
            });
        } catch {
            throw new ServiceError(
                "EVIDENCE_UNAVAILABLE",
                "Evidence is unavailable or access was denied.",
                403,
            );
        }
        const safeResult = protectSensitiveOutput(result) as Record<string, unknown>;
        if (digestMcpResult(safeResult) !== query.resultDigest)
            throw new ServiceError(
                "EVIDENCE_CHANGED",
                "Source data has changed; run a new query.",
                409,
            );
        // Recheck session ownership/deletion after the asynchronous business authorization.
        await this.store.getEvidence(referenceId, principal);
        return {
            ...(protectSensitiveOutput(evidence) as typeof evidence),
            verification: "matched" as const,
            verifiedAt: new Date().toISOString(),
            result: safeResult,
        };
    }

    /** 创建快照。 */
    async createSnapshot(
        body: unknown,
        mode: "assistant" | "standalone",
        principal: VerifiedPrincipal,
    ): Promise<ContextSnapshot> {
        requireSafeInput(body);
        const snapshot = await this.contexts.create(body, mode, principal);
        requireSafeInput({
            page: snapshot.context.page,
            object: snapshot.context.object,
            business: snapshot.context.business,
            hostActions: snapshot.context.hostActions,
        });
        await this.store.saveSnapshot(snapshot);
        return snapshot;
    }

    /** 创建会话。 */
    async createSession(body: unknown, principal: VerifiedPrincipal) {
        const input = parseOrThrow(createSessionRequestSchema, body);
        if (input.title !== undefined) requireSafeInput(input.title);
        await this.models?.prepare(principal);
        const modelId =
            input.modelId ?? this.models?.list(principal).items.find((m) => m.isDefault)?.id;
        if (modelId) this.models?.select(modelId, principal);
        return this.store.createSession(principal, input.mode, input.title, modelId);
    }

    /** 更新会话标题、模型或归档状态。 */
    async patchSession(id: string, body: unknown, principal: VerifiedPrincipal) {
        const input = parseOrThrow(patchSessionRequestSchema, body);
        if (input.title !== undefined) requireSafeInput(input.title);
        await this.models?.prepare(principal);
        if (input.modelId) this.models?.select(input.modelId, principal);
        return this.store.patchSession(id, principal, {
            ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(input.archived === undefined ? {} : { archived: input.archived }),
        });
    }

    /** 创建运行。 */
    async createRun(
        sessionId: string,
        body: unknown,
        principal: VerifiedPrincipal,
        execution?: {
            readOnlyEvaluation: true;
            evaluationExperimentId: string;
            modelConfigVersion: string;
        },
    ) {
        const input = parseOrThrow(createRunRequestSchema, body);
        if (execution && !principal.permissionScopes.includes("platform:admin"))
            throw new ServiceError("FORBIDDEN", "仅平台管理员可以执行离线评测。", 403);
        const command = input.message.trim();
        if (
            (command === "/clear" || command === "/compact") &&
            (execution || input.attachmentIds?.length)
        )
            throw new ServiceError(
                "INVALID_INPUT",
                "上下文命令仅支持普通会话中的纯文本操作。",
                400,
            );
        if (execution && input.attachmentIds?.length)
            throw new ServiceError("INVALID_INPUT", "离线评测仅支持文本输入。", 400);
        if (input.attachmentIds?.length && !this.attachments)
            throw new ServiceError("ATTACHMENTS_UNAVAILABLE", "附件服务不可用。", 503);

        /** 创建当前状态。 */
        const create = async () => {
            const session = await this.store.requireSession(sessionId, principal);
            await this.models?.prepare(principal);
            requireSafeInput(input.message);
            const binding = this.models
                ? {
                      modelConfigVersion: this.models.version(session.modelId, principal),
                      expectedModelId: session.modelId ?? "",
                  }
                : {};
            if (execution && binding.modelConfigVersion !== execution.modelConfigVersion)
                throw new ServiceError("MODEL_CONFIGURATION_CHANGED", "实验模型配置已变化。", 409);
            const attachments = await this.attachments?.selected(
                sessionId,
                input.attachmentIds ?? [],
                principal,
            );
            const result = await this.admitted(
                principal,
                async () => {
                    const created = await this.store.createRun({
                        principal,
                        sessionId,
                        ...input,
                        ...binding,
                        ...execution,
                        ...(attachments?.length ? { attachments } : {}),
                    });
                    return created;
                },
                (result) => this.runner.start(result.run, principal),
                binding.modelConfigVersion,
            );
            // Idempotency keys cannot silently change the referenced documents or question.
            if (
                result.run.message !== input.message ||
                result.run.readOnlyEvaluation !== execution?.readOnlyEvaluation ||
                result.run.evaluationExperimentId !== execution?.evaluationExperimentId ||
                JSON.stringify(result.run.attachments?.map((a) => a.id) ?? []) !==
                    JSON.stringify(input.attachmentIds ?? [])
            )
                throw new ServiceError("IDEMPOTENCY_CONFLICT", "重复请求的内容不一致。", 409);
            return result.run;
        };
        return this.attachments ? this.attachments.withOwnerLock(principal, create) : create();
    }

    /** 从中断 Run 恢复执行（审批表单等 resume payload）。 */
    async resumeRun(runId: string, body: unknown, principal: VerifiedPrincipal) {
        const input = parseOrThrow(resumeRunRequestSchema, body);
        const previous = await this.store.requireRun(runId, principal);
        if (previous.readOnlyEvaluation)
            throw new ServiceError("CONFLICT", "离线评测运行不支持从中断恢复。", 409);
        if (input.status === "resolved" && "form" in input.payload)
            requireSafeInput(input.payload.form.action.context.values);
        await this.models?.prepare(principal);
        this.models?.modelForVersion(previous.modelConfigVersion, principal);
        const result = await this.admitted(
            principal,
            () =>
                this.store.createResumeRun({
                    principal,
                    interruptedRunId: runId,
                    response: input,
                }),
            (result) => this.runner.resume(result.run, principal, input),
            previous.modelConfigVersion,
        );
        return result.run;
    }
}
