/** 平台 REST 与 SSE 的统一入口，组合域客户端并实现 ChatAgentPort。 */

import {
    memoryEntrySchema,
    memorySettingsSchema,
    memoryHistoryPageSchema,
    type MemoryClient,
    expressionPreferencesSchema,
    type ExpressionPreferences,
} from "@assistant/contracts";
import type { CsvDraftRequest } from "../chat/port.js";
import type { RunFeedback, RunFeedbackReview } from "../types/resources.js";
import type { SessionPageDto, SessionPageOptions } from "../types/resources.js";
import type {
    SecurityConfiguration,
    SecurityStatus,
    AgUiEvent,
    AssistantEvent,
    ResumeRunRequest,
    McpConfigurationDto,
    McpConnectionInput,
    McpDiscoveryDto,
    McpSkillDiscoveryDto,
    ModelDto,
    ModelInput,
    ModelConfigurationDto,
    TokenUsageQuery,
    TokenUsageReport,
    AttachmentPolicy,
    AttachmentDto,
    AttachmentSection,
    RunTracePage,
    RunTraceDetail,
    EvaluationCommand,
    EvaluationSetCommand,
    EvaluationStatus,
    TraceGovernancePolicy,
    TraceCleanupPlan,
    TraceCleanupResult,
    TraceExportDocument,
    TraceOperationsPolicy,
    TraceMetrics,
    TraceAlert,
    TraceArchive,
    TraceKeyInventory,
    TraceRotationPlan,
    IntegrationCatalog,
    IntegrationChange,
    IntegrationToolActionChange,
} from "@assistant/contracts";

import type {
    SessionDto,
    MessageListDto,
    RunDto,
    EvidenceDto,
    ProtectionAuditQuery,
    ProtectionAuditRecord,
    ProtectionAuditSource,
} from "../types/resources.js";
import type { ChatAgentPort } from "../chat/port.js";
import type { AssistantTransportOptions } from "./options.js";

import { HttpClient } from "./http-client.js";
import { createAttachmentsClient } from "../chat/attachments.js";
import { createSessionsClient } from "../chat/sessions.js";
import { createRunsClient } from "../chat/runs.js";
import { createModelsClient } from "../management/models.js";
import { createMcpClient } from "../management/mcp.js";
import { createTracesClient } from "../management/traces.js";
import { createUsageClient } from "../management/usage.js";
import { createEmbedClient } from "../host/embed.js";
import { createStreamingClient } from "../streaming/run-events.js";

type JsonObject = Record<string, unknown>;

/**
 * 管理台与 Chat 共用的 HTTP 门面。
 * 除 security 等少量直连接口外，方法均转发至对应子客户端。
 */
export class AssistantApiTransport implements ChatAgentPort<AssistantEvent> {
    readonly memory: MemoryClient = {
        list: async () => memoryEntrySchema.array().parse(await this.#http.request("/me/memories")),
        save: async (input, id) =>
            memoryEntrySchema.parse(
                await this.#http.request(
                    id ? `/me/memories/${encodeURIComponent(id)}` : "/me/memories",
                    { method: id ? "PATCH" : "POST", body: JSON.stringify(input) },
                ),
            ),
        remove: async (id) => {
            await this.#http.request(`/me/memories/${encodeURIComponent(id)}`, {
                method: "DELETE",
            });
        },
        settings: async (input) =>
            memorySettingsSchema.parse(
                await this.#http.request(
                    "/me/memory-settings",
                    input ? { method: "PATCH", body: JSON.stringify(input) } : {},
                ),
            ),
        search: async (query, cursor, from, to) => {
            const params = new URLSearchParams({ q: query });
            if (cursor) params.set("cursor", cursor);
            if (from) params.set("from", from);
            if (to) params.set("to", to);
            return memoryHistoryPageSchema.parse(
                await this.#http.request(`/me/history-search?${params}`),
            );
        },
        source: (id) => this.#http.request(`/me/history-search/${encodeURIComponent(id)}`),
    };
    /** 读取独立工具与扩展的安装目录。 */
    integrationCatalog(): Promise<IntegrationCatalog & { configured?: boolean }> {
        return this.#http.request("/integrations");
    }

    /** 提交带制品摘要和目录修订的变更。 */
    changeIntegration(
        input: IntegrationChange | IntegrationToolActionChange,
    ): Promise<{ revision: number }> {
        return this.#http.request("/integrations", {
            method: "POST",
            body: JSON.stringify(input),
        });
    }
    /** 批量读取会话中的本人反馈。 */
    sessionFeedback(sessionId: string): Promise<{ items: RunFeedback[] }> {
        return this.#http.request(`/sessions/${encodeURIComponent(sessionId)}/feedback`);
    }

    /** 读取、保存或撤回当前用户的 Run 反馈。 */
    async runFeedback(
        runId: string,
        input?: Pick<RunFeedback, "rating" | "note"> | null,
    ): Promise<RunFeedback | null> {
        const path = `/runs/${encodeURIComponent(runId)}/feedback`;
        if (input === undefined) return this.#http.request(path);
        if (input === null) {
            await this.#http.request(path, { method: "DELETE" });
            return null;
        }
        return this.#http.request(path, { method: "PUT", body: JSON.stringify(input) });
    }

    /** 获取平台管理员可见的反馈列表。 */
    listRunFeedback(rating?: RunFeedback["rating"], before?: string) {
        const query = new URLSearchParams();
        if (rating) query.set("rating", rating);
        if (before) query.set("before", before);
        return this.#http.request<{
            items: RunFeedbackReview[];
            nextCursor: string | null;
            total?: number;
        }>(`/run-feedback?${query}`);
    }

    readonly #http: HttpClient;

    /** 查询当前租户的评测用例。 */
    listEvaluationCases(status?: EvaluationStatus, cursor?: string) {
        return this.#traces.listEvaluationCases(status, cursor);
    }

    /** 读取用例及已发布版本。 */
    getEvaluationCase(caseId: string) {
        return this.#traces.getEvaluationCase(caseId);
    }

    /** 查询评测记录，可按用例筛选。 */
    listEvaluationRecords(caseId?: string, cursor?: string) {
        return this.#traces.listEvaluationRecords(caseId, cursor);
    }

    /** 提交人工评测变更。 */
    writeEvaluation(command: EvaluationCommand) {
        return this.#traces.writeEvaluation(command);
    }

    listEvaluationSets(cursor?: string) {
        return this.#traces.listEvaluationSets(cursor);
    }

    getEvaluationSet(id: string, version?: number) {
        return this.#traces.getEvaluationSet(id, version);
    }

    startEvaluationExperiment(input: { setId: string; version: number; requestId: string }) {
        return this.#traces.startEvaluationExperiment(input);
    }

    getEvaluationExperiment(id: string) {
        return this.#traces.getEvaluationExperiment(id);
    }

    writeEvaluationSet(command: EvaluationSetCommand) {
        return this.#traces.writeEvaluationSet(command);
    }
    readonly #options: AssistantTransportOptions;
    /** 克隆 Transport 并将 MCP 连接治理固定为 personal 作用域。 */
    forPersonalMcp(): AssistantApiTransport {
        return new AssistantApiTransport({ ...this.#options, mcpScope: "personal" });
    }

    readonly #attachments: ReturnType<typeof createAttachmentsClient>;
    readonly #sessions: ReturnType<typeof createSessionsClient>;
    readonly #runs: ReturnType<typeof createRunsClient>;
    readonly #models: ReturnType<typeof createModelsClient>;
    readonly #mcp: ReturnType<typeof createMcpClient>;
    readonly #traces: ReturnType<typeof createTracesClient>;
    readonly #usage: ReturnType<typeof createUsageClient>;
    readonly #embed: ReturnType<typeof createEmbedClient>;
    readonly #streaming: ReturnType<typeof createStreamingClient>;

    /** 共享 HttpClient，并按 mcpScope 注入 MCP 子客户端；streaming 依赖 getRun 判断 SSE 是否可重连。 */
    constructor(options: AssistantTransportOptions) {
        this.#options = options;
        const http = new HttpClient(options);
        this.#http = http;

        this.#attachments = createAttachmentsClient(http);
        this.#sessions = createSessionsClient(http);
        this.#runs = createRunsClient(http);
        this.#models = createModelsClient(http);
        this.#mcp = createMcpClient(http, options.mcpScope);
        this.#traces = createTracesClient(http);
        this.#usage = createUsageClient(http);
        this.#embed = createEmbedClient(http);

        this.#streaming = createStreamingClient(
            http,
            (runId) => this.getRun(runId),
            options.reconnectAttempts ?? 2,
        );
    }

    // --- 安全治理（直连 HttpClient，不走子客户端）---

    /** 读取平台安全配置；cache: no-store 避免 Shell 缓存敏感策略。 */
    getSecurityConfiguration(): Promise<SecurityConfiguration> {
        return this.#http.request("/security/configuration", { cache: "no-store" });
    }

    /** 更新平台安全配置。 */
    saveSecurityConfiguration(input: SecurityConfiguration): Promise<SecurityConfiguration> {
        return this.#http.request("/security/configuration", {
            method: "PUT",
            body: JSON.stringify(input),
        });
    }

    /** 查询安全子系统运行状态。 */
    getSecurityStatus(): Promise<SecurityStatus> {
        return this.#http.request("/security/status", { cache: "no-store" });
    }

    // --- 附件（ChatAgentPort 可选能力）---

    /** 查询附件上传策略。 */
    attachmentPolicy(): Promise<AttachmentPolicy> {
        return this.#attachments.attachmentPolicy();
    }

    /** 上传会话附件。 */
    uploadAttachment(sessionId: string, file: File, signal?: AbortSignal): Promise<AttachmentDto> {
        return this.#attachments.uploadAttachment(sessionId, file, signal);
    }

    /** 删除未发送的会话附件。 */
    removeAttachment(sessionId: string, id: string): Promise<void> {
        return this.#attachments.removeAttachment(sessionId, id);
    }

    /** 获取附件文本分段。 */
    /** 读取、明确保存或删除本人表达偏好。 */
    async expressionPreferences(
        input?: ExpressionPreferences | null,
    ): Promise<ExpressionPreferences | null> {
        if (input === null) {
            await this.#http.request("/me/expression-preferences", { method: "DELETE" });
            return null;
        }
        const result = await this.#http.request(
            "/me/expression-preferences",
            input === undefined
                ? {}
                : { method: "PUT", body: JSON.stringify({ confirmed: true, preferences: input }) },
        );
        return expressionPreferencesSchema.parse(result);
    }

    csvDraft(sessionId: string, id: string, input: CsvDraftRequest) {
        return this.#attachments.csvDraft(sessionId, id, input);
    }

    attachmentText(sessionId: string, id: string): Promise<{ sections: AttachmentSection[] }> {
        return this.#attachments.attachmentText(sessionId, id);
    }

    /** 下载附件二进制内容。 */
    downloadAttachment(sessionId: string, id: string): Promise<Blob> {
        return this.#attachments.downloadAttachment(sessionId, id);
    }

    // --- 会话与消息（ChatAgentPort）---

    /** 列出当前用户会话。 */
    listSessions(): Promise<{ items: SessionDto[] }> {
        return this.#sessions.listSessions();
    }

    /** 游标分页列出会话。 */
    listSessionPage(options: SessionPageOptions = {}): Promise<SessionPageDto> {
        return this.#sessions.listSessionPage(options);
    }

    /** 创建 assistant 或 standalone 会话。 */
    createSession(input: {
        title?: string;
        modelId?: string;
        mode: "assistant" | "standalone";
    }): Promise<SessionDto> {
        return this.#sessions.createSession(input);
    }

    /** 更新标题、归档或模型。 */
    updateSession(
        id: string,
        input: { title?: string; archived?: boolean; modelId?: string },
    ): Promise<SessionDto> {
        return this.#sessions.updateSession(id, input);
    }

    /** 删除会话。 */
    deleteSession(id: string): Promise<void> {
        return this.#sessions.deleteSession(id);
    }

    /** 加载消息与 pendingInterrupts。 */
    contextUsage(sessionId: string) {
        return this.#sessions.contextUsage(sessionId);
    }

    listMessages(sessionId: string, options?: SessionPageOptions): Promise<MessageListDto> {
        return this.#sessions.listMessages(sessionId, options);
    }

    // --- Run、快照与 Evidence（ChatAgentPort）---

    /** 固化页面 Context 为快照。 */
    createContextSnapshot(
        context: JsonObject,
        mode: "assistant" | "standalone" = "standalone",
    ): Promise<{ id: string; version: string; capturedAt: string }> {
        return this.#runs.createContextSnapshot(context, mode);
    }

    /** 在会话下发起 Run。 */
    createRun(
        sessionId: string,
        input: {
            message: string;
            contextSnapshotId: string;
            clientRequestId: string;
            attachmentIds?: string[];
        },
    ): Promise<RunDto> {
        return this.#runs.createRun(sessionId, input);
    }

    /** 查询 Run 状态。 */
    getRun(runId: string): Promise<RunDto> {
        return this.#runs.getRun(runId);
    }

    /** 取消 Run。 */
    cancelRun(runId: string): Promise<{ status: string }> {
        return this.#runs.cancelRun(runId);
    }

    /** 从中断恢复 Run。 */
    resumeRun(runId: string, input: ResumeRunRequest): Promise<RunDto> {
        return this.#runs.resumeRun(runId, input);
    }

    /** 解析 Evidence 引用。 */
    resolveEvidence(referenceId: string): Promise<EvidenceDto> {
        return this.#runs.resolveEvidence(referenceId);
    }

    // --- 模型配置（管理台）---

    /** 列出可用模型目录。 */
    listModels(): Promise<{ items: ModelDto[] }> {
        return this.#models.listModels();
    }

    /** 读取 platform 或 personal 模型配置。 */
    getModelConfiguration(
        scope: "platform" | "personal" = "platform",
    ): Promise<ModelConfigurationDto> {
        return this.#models.getModelConfiguration(scope);
    }

    /** 新建或编辑模型配置项。 */
    saveModel(
        input: ModelInput,
        edit = false,
        scope: "platform" | "personal" = "platform",
    ): Promise<ModelConfigurationDto> {
        return this.#models.saveModel(input, edit, scope);
    }

    /** 对指定 revision 做连通性验证。 */
    /** 保存供应商地域凭据。 */
    saveModelProviderCredential(
        input: Parameters<ReturnType<typeof createModelsClient>["saveModelProviderCredential"]>[0],
        scope: "platform" | "personal" = "platform",
    ) {
        return this.#models.saveModelProviderCredential(input, scope);
    }

    getModelProviders() {
        return this.#models.getModelProviders();
    }

    changeModelProvider(
        input: Parameters<ReturnType<typeof createModelsClient>["changeModelProvider"]>[0],
    ) {
        return this.#models.changeModelProvider(input);
    }

    testModel(
        id: string,
        revision: number,
        scope: "platform" | "personal" = "platform",
    ): Promise<{ ok: boolean; message: string }> {
        return this.#models.testModel(id, revision, scope);
    }

    // --- MCP 连接治理（路径随构造时 mcpScope 变化）---

    /** 列出已注册的 MCP Server 元数据。 */
    listMcpServers(): Promise<{ items: JsonObject[] }> {
        return this.#mcp.listMcpServers();
    }

    /** 获取当前作用域下的连接与审批状态。 */
    getMcpConfiguration(): Promise<McpConfigurationDto> {
        return this.#mcp.getMcpConfiguration();
    }

    /** 创建或更新 MCP 连接配置。 */
    saveMcpConnection(input: McpConnectionInput, edit = false): Promise<McpConfigurationDto> {
        return this.#mcp.saveMcpConnection(input, edit);
    }

    /** 探测连接并返回 Tool 发现结果。 */
    testMcpConnection(serverId: string, revision: number): Promise<McpDiscoveryDto> {
        return this.#mcp.testMcpConnection(serverId, revision);
    }

    /** 探测 Skill 发现结果。 */
    testMcpSkills(serverId: string, revision: number): Promise<McpSkillDiscoveryDto> {
        return this.#mcp.testMcpSkills(serverId, revision);
    }

    /** 批准指定 discovery 中的 Skill 名称列表。 */
    approveMcpSkills(
        serverId: string,
        revision: number,
        discoveryId: string,
        skillNames: string[],
    ): Promise<McpConfigurationDto> {
        return this.#mcp.approveMcpSkills(serverId, revision, discoveryId, skillNames);
    }

    /** 撤销已批准的 Skill。 */
    revokeMcpSkills(
        serverId: string,
        revision: number,
        skillName?: string,
        discoveryId?: string,
    ): Promise<McpConfigurationDto> {
        return this.#mcp.revokeMcpSkills(serverId, revision, skillName, discoveryId);
    }

    /** 批准 discovery 中的 Tool 名称列表。 */
    approveMcpTools(
        serverId: string,
        revision: number,
        discoveryId: string,
        toolNames: string[],
        append?: true,
    ): Promise<McpConfigurationDto> {
        return this.#mcp.approveMcpTools(serverId, revision, discoveryId, toolNames, append);
    }

    /** 撤销单个已批准工具。 */
    revokeMcpTool(
        serverId: string,
        revision: number,
        toolName: string,
    ): Promise<McpConfigurationDto> {
        return this.#mcp.revokeMcpTool(serverId, revision, toolName);
    }

    /** 启用或禁用连接，不改变审批记录。 */
    setMcpConnectionEnabled(
        serverId: string,
        revision: number,
        enabled: boolean,
    ): Promise<McpConfigurationDto> {
        return this.#mcp.setMcpConnectionEnabled(serverId, revision, enabled);
    }

    /** 删除连接配置（需匹配 revision）。 */
    removeMcpConnection(serverId: string, revision: number): Promise<McpConfigurationDto> {
        return this.#mcp.removeMcpConnection(serverId, revision);
    }

    /** 列出平台已批准 Tool 目录。 */
    listMcpTools(): Promise<{ items: JsonObject[] }> {
        return this.#mcp.listMcpTools();
    }

    /** 列出平台扩展点注册信息。 */
    listPlatformExtensions(): Promise<{ items: JsonObject[] }> {
        return this.#mcp.listPlatformExtensions();
    }

    // --- 追踪运维与 run-traces ---

    /** 读取追踪运维策略。 */
    traceOperationsPolicy(): Promise<TraceOperationsPolicy> {
        return this.#traces.traceOperationsPolicy();
    }

    /** 按时间范围查询追踪指标。 */
    traceMetrics(from?: string, to?: string): Promise<TraceMetrics> {
        return this.#traces.traceMetrics(from, to);
    }

    /** 列出当前告警（可能被截断）。 */
    traceAlerts(): Promise<{ items: TraceAlert[]; truncated: boolean }> {
        return this.#traces.traceAlerts();
    }

    /** 确认单条告警。 */
    acknowledgeTraceAlert(id: string): Promise<{ status: string }> {
        return this.#traces.acknowledgeTraceAlert(id);
    }

    /** 触发服务端告警评估。 */
    evaluateTraceAlerts(): Promise<{ healthy: boolean }> {
        return this.#traces.evaluateTraceAlerts();
    }

    /** 分页列出追踪归档。 */
    traceArchives(
        cursor?: string,
    ): Promise<{ items: TraceArchive[]; nextCursor?: string; total?: number }> {
        return this.#traces.traceArchives(cursor);
    }

    /** 为指定 Run 创建归档。 */
    createTraceArchive(
        runId: string,
        includeContent: boolean,
        requestId: string,
    ): Promise<TraceArchive> {
        return this.#traces.createTraceArchive(runId, includeContent, requestId);
    }

    /** 下载归档文档。 */
    downloadTraceArchive(id: string): Promise<unknown> {
        return this.#traces.downloadTraceArchive(id);
    }

    /** 永久清除归档。 */
    purgeTraceArchive(id: string): Promise<{ status: string }> {
        return this.#traces.purgeTraceArchive(id);
    }

    /** 轮换归档密钥材料。 */
    rotateTraceArchive(id: string): Promise<TraceArchive> {
        return this.#traces.rotateTraceArchive(id);
    }

    /** 列出追踪加密密钥清单。 */
    traceKeyInventory(): Promise<TraceKeyInventory> {
        return this.#traces.traceKeyInventory();
    }

    /** 预览密钥轮换计划。 */
    prepareTraceRotation(): Promise<TraceRotationPlan> {
        return this.#traces.prepareTraceRotation();
    }

    /** 执行轮换，需提交 confirmationDigest。 */
    executeTraceRotation(
        id: string,
        confirmationDigest: string,
    ): Promise<{ rotatedSpans: number }> {
        return this.#traces.executeTraceRotation(id, confirmationDigest);
    }

    /** 读取 run-traces 治理策略。 */
    traceGovernancePolicy(): Promise<TraceGovernancePolicy> {
        return this.#traces.traceGovernancePolicy();
    }

    /** 预览保留期清理计划。 */
    previewTraceCleanup(): Promise<TraceCleanupPlan> {
        return this.#traces.previewTraceCleanup();
    }

    /** 执行清理，需 confirmationDigest。 */
    executeTraceCleanup(id: string, confirmationDigest: string): Promise<TraceCleanupResult> {
        return this.#traces.executeTraceCleanup(id, confirmationDigest);
    }

    /** 导出单次 Run 的追踪包。 */
    exportRunTrace(id: string, includeContent: boolean): Promise<TraceExportDocument> {
        return this.#traces.exportRunTrace(id, includeContent);
    }

    /** 分页列出 Run 追踪索引。 */
    listRunTraces(
        query: {
            cursor?: string;
            sessionId?: string;
            groupBy?: "session";
            includeTotal?: boolean;
            sessionName?: string;
        } = {},
    ): Promise<RunTracePage> {
        return this.#traces.listRunTraces(query);
    }

    /** 获取 Run 追踪详情，可选 span 游标。 */
    getRunTrace(id: string, cursor?: string): Promise<RunTraceDetail> {
        return this.#traces.getRunTrace(id, cursor);
    }

    /** 按 span 与 input/output 侧读取受策略管控的内容。 */
    getRunTraceContent(
        runId: string,
        spanId: string,
        side: "input" | "output",
    ): Promise<{ value: unknown; policyVersion: string; digest?: string }> {
        return this.#traces.getRunTraceContent(runId, spanId, side);
    }

    // --- 用量与 MCP 防护审计 ---

    /** 查询 Token 用量报表。 */
    getTokenUsage(query: TokenUsageQuery = {}): Promise<TokenUsageReport> {
        return this.#usage.getTokenUsage(query);
    }

    /** 分页查询 MCP 脱敏/拦截审计记录。 */
    getProtectionAudit(
        query: ProtectionAuditQuery = {},
    ): Promise<{ items: ProtectionAuditRecord[]; nextCursor?: string; total?: number }> {
        return this.#usage.getProtectionAudit(query);
    }

    /** 读取平台审计来源与同步状态。 */
    getProtectionAuditSources(): Promise<{ items: ProtectionAuditSource[] }> {
        return this.#usage.getProtectionAuditSources();
    }

    /** 请求后台重试指定审计来源。 */
    retryProtectionAuditSource(serverId: string): Promise<{ accepted: true }> {
        return this.#usage.retryProtectionAuditSource(serverId);
    }

    // --- iframe 嵌入凭证 ---

    /** 为 targetOrigin 签发短期 embed ticket。 */
    createEmbedTicket(targetOrigin: string): Promise<{ ticket: string; expiresAt: string }> {
        return this.#embed.createEmbedTicket(targetOrigin);
    }

    /** 子页面用 ticket 兑换 accessCredential。 */
    exchangeEmbedTicket(
        ticket: string,
        origin?: string,
    ): Promise<{ accessCredential: string; expiresIn: number }> {
        return this.#embed.exchangeEmbedTicket(ticket, origin);
    }

    // --- Run 事件流 ---

    /** 订阅平台 AssistantEvent SSE。 */
    async *watchRun(runId: string, signal?: AbortSignal): AsyncGenerator<AssistantEvent> {
        yield* this.#streaming.watchRun(runId, signal);
    }

    /** 订阅 AG-UI 事件 SSE；AgUiChatAgentPort 亦通过此方法暴露。 */
    async *watchRunAgUi(runId: string, signal?: AbortSignal): AsyncGenerator<AgUiEvent> {
        yield* this.#streaming.watchRunAgUi(runId, signal);
    }
}
