/** API传输模块，负责 src/client 下的实现。 */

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
} from "@assistant/contracts";

import type {
    SessionDto,
    MessageListDto,
    RunDto,
    EvidenceDto,
    ProtectionAuditQuery,
    ProtectionAuditRecord,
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

export class AssistantApiTransport implements ChatAgentPort<AssistantEvent> {
    readonly #http: HttpClient;
    readonly #options: AssistantTransportOptions;

    /** 提供forPersonalMCP。 */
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

    /** 初始化实例依赖与状态。 */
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

    /** 获取安全配置。 */
    getSecurityConfiguration(): Promise<SecurityConfiguration> {
        return this.#http.request("/security/configuration", { cache: "no-store" });
    }

    /** 保存安全配置。 */
    saveSecurityConfiguration(input: SecurityConfiguration): Promise<SecurityConfiguration> {
        return this.#http.request("/security/configuration", {
            method: "PUT",
            body: JSON.stringify(input),
        });
    }

    /** 获取安全状态。 */
    getSecurityStatus(): Promise<SecurityStatus> {
        return this.#http.request("/security/status", { cache: "no-store" });
    }

    /** 提供附件策略。 */
    attachmentPolicy(): Promise<AttachmentPolicy> {
        return this.#attachments.attachmentPolicy();
    }

    /** 提供upload附件。 */
    uploadAttachment(sessionId: string, file: File, signal?: AbortSignal): Promise<AttachmentDto> {
        return this.#attachments.uploadAttachment(sessionId, file, signal);
    }

    /** 移除附件。 */
    removeAttachment(sessionId: string, id: string): Promise<void> {
        return this.#attachments.removeAttachment(sessionId, id);
    }

    /** 提供附件文本。 */
    attachmentText(sessionId: string, id: string): Promise<{ sections: AttachmentSection[] }> {
        return this.#attachments.attachmentText(sessionId, id);
    }

    /** 提供download附件。 */
    downloadAttachment(sessionId: string, id: string): Promise<Blob> {
        return this.#attachments.downloadAttachment(sessionId, id);
    }

    /** 列出会话。 */
    listSessions(): Promise<{ items: SessionDto[] }> {
        return this.#sessions.listSessions();
    }

    /** 列出会话分页。 */
    listSessionPage(options: SessionPageOptions = {}): Promise<SessionPageDto> {
        return this.#sessions.listSessionPage(options);
    }

    /** 创建会话。 */
    createSession(input: {
        title?: string;
        modelId?: string;
        mode: "assistant" | "standalone";
    }): Promise<SessionDto> {
        return this.#sessions.createSession(input);
    }

    /** 更新会话。 */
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

    /** 列出消息。 */
    listMessages(sessionId: string): Promise<MessageListDto> {
        return this.#sessions.listMessages(sessionId);
    }

    /** 创建上下文快照。 */
    createContextSnapshot(
        context: JsonObject,
        mode: "assistant" | "standalone" = "standalone",
    ): Promise<{ id: string; version: string; capturedAt: string }> {
        return this.#runs.createContextSnapshot(context, mode);
    }

    /** 创建运行。 */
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

    /** 获取运行。 */
    getRun(runId: string): Promise<RunDto> {
        return this.#runs.getRun(runId);
    }

    /** 取消运行。 */
    cancelRun(runId: string): Promise<{ status: string }> {
        return this.#runs.cancelRun(runId);
    }

    /** 提供恢复运行。 */
    resumeRun(runId: string, input: ResumeRunRequest): Promise<RunDto> {
        return this.#runs.resumeRun(runId, input);
    }

    /** 解析证据。 */
    resolveEvidence(referenceId: string): Promise<EvidenceDto> {
        return this.#runs.resolveEvidence(referenceId);
    }

    /** 列出模型。 */
    listModels(): Promise<{ items: ModelDto[] }> {
        return this.#models.listModels();
    }

    /** 获取模型配置。 */
    getModelConfiguration(
        scope: "platform" | "personal" = "platform",
    ): Promise<ModelConfigurationDto> {
        return this.#models.getModelConfiguration(scope);
    }

    /** 保存模型。 */
    saveModel(
        input: ModelInput,
        edit = false,
        scope: "platform" | "personal" = "platform",
    ): Promise<ModelConfigurationDto> {
        return this.#models.saveModel(input, edit, scope);
    }

    /** 验证模型。 */
    testModel(
        id: string,
        revision: number,
        scope: "platform" | "personal" = "platform",
    ): Promise<{ ok: boolean; message: string }> {
        return this.#models.testModel(id, revision, scope);
    }

    /** 列出MCPServers。 */
    listMcpServers(): Promise<{ items: JsonObject[] }> {
        return this.#mcp.listMcpServers();
    }

    /** 获取MCP配置。 */
    getMcpConfiguration(): Promise<McpConfigurationDto> {
        return this.#mcp.getMcpConfiguration();
    }

    /** 保存MCP连接。 */
    saveMcpConnection(input: McpConnectionInput, edit = false): Promise<McpConfigurationDto> {
        return this.#mcp.saveMcpConnection(input, edit);
    }

    /** 验证MCP连接。 */
    testMcpConnection(serverId: string, revision: number): Promise<McpDiscoveryDto> {
        return this.#mcp.testMcpConnection(serverId, revision);
    }

    /** 验证MCP技能。 */
    testMcpSkills(serverId: string, revision: number): Promise<McpSkillDiscoveryDto> {
        return this.#mcp.testMcpSkills(serverId, revision);
    }

    /** 批准MCP技能。 */
    approveMcpSkills(
        serverId: string,
        revision: number,
        discoveryId: string,
        skillNames: string[],
    ): Promise<McpConfigurationDto> {
        return this.#mcp.approveMcpSkills(serverId, revision, discoveryId, skillNames);
    }

    /** 提供revokeMCP技能。 */
    revokeMcpSkills(serverId: string, revision: number): Promise<McpConfigurationDto> {
        return this.#mcp.revokeMcpSkills(serverId, revision);
    }

    /** 批准MCP工具。 */
    approveMcpTools(
        serverId: string,
        revision: number,
        discoveryId: string,
        toolNames: string[],
    ): Promise<McpConfigurationDto> {
        return this.#mcp.approveMcpTools(serverId, revision, discoveryId, toolNames);
    }

    /** 设置MCP连接启用。 */
    setMcpConnectionEnabled(
        serverId: string,
        revision: number,
        enabled: boolean,
    ): Promise<McpConfigurationDto> {
        return this.#mcp.setMcpConnectionEnabled(serverId, revision, enabled);
    }

    /** 移除MCP连接。 */
    removeMcpConnection(serverId: string, revision: number): Promise<McpConfigurationDto> {
        return this.#mcp.removeMcpConnection(serverId, revision);
    }

    /** 列出MCP工具。 */
    listMcpTools(): Promise<{ items: JsonObject[] }> {
        return this.#mcp.listMcpTools();
    }

    /** 列出平台扩展。 */
    listPlatformExtensions(): Promise<{ items: JsonObject[] }> {
        return this.#mcp.listPlatformExtensions();
    }

    /** 提供追踪操作策略。 */
    traceOperationsPolicy(): Promise<TraceOperationsPolicy> {
        return this.#traces.traceOperationsPolicy();
    }

    /** 提供追踪Metrics。 */
    traceMetrics(from?: string, to?: string): Promise<TraceMetrics> {
        return this.#traces.traceMetrics(from, to);
    }

    /** 提供追踪Alerts。 */
    traceAlerts(): Promise<{ items: TraceAlert[]; truncated: boolean }> {
        return this.#traces.traceAlerts();
    }

    /** 提供acknowledge追踪Alert。 */
    acknowledgeTraceAlert(id: string): Promise<{ status: string }> {
        return this.#traces.acknowledgeTraceAlert(id);
    }

    /** 提供evaluate追踪Alerts。 */
    evaluateTraceAlerts(): Promise<{ healthy: boolean }> {
        return this.#traces.evaluateTraceAlerts();
    }

    /** 提供追踪Archives。 */
    traceArchives(cursor?: string): Promise<{ items: TraceArchive[]; nextCursor?: string }> {
        return this.#traces.traceArchives(cursor);
    }

    /** 创建追踪归档。 */
    createTraceArchive(
        runId: string,
        includeContent: boolean,
        requestId: string,
    ): Promise<TraceArchive> {
        return this.#traces.createTraceArchive(runId, includeContent, requestId);
    }

    /** 提供download追踪归档。 */
    downloadTraceArchive(id: string): Promise<unknown> {
        return this.#traces.downloadTraceArchive(id);
    }

    /** 提供purge追踪归档。 */
    purgeTraceArchive(id: string): Promise<{ status: string }> {
        return this.#traces.purgeTraceArchive(id);
    }

    /** 提供rotate追踪归档。 */
    rotateTraceArchive(id: string): Promise<TraceArchive> {
        return this.#traces.rotateTraceArchive(id);
    }

    /** 提供追踪键Inventory。 */
    traceKeyInventory(): Promise<TraceKeyInventory> {
        return this.#traces.traceKeyInventory();
    }

    /** 提供prepare追踪Rotation。 */
    prepareTraceRotation(): Promise<TraceRotationPlan> {
        return this.#traces.prepareTraceRotation();
    }

    /** 执行追踪Rotation。 */
    executeTraceRotation(
        id: string,
        confirmationDigest: string,
    ): Promise<{ rotatedSpans: number }> {
        return this.#traces.executeTraceRotation(id, confirmationDigest);
    }

    /** 提供追踪Governance策略。 */
    traceGovernancePolicy(): Promise<TraceGovernancePolicy> {
        return this.#traces.traceGovernancePolicy();
    }

    /** 提供preview追踪Cleanup。 */
    previewTraceCleanup(): Promise<TraceCleanupPlan> {
        return this.#traces.previewTraceCleanup();
    }

    /** 执行追踪Cleanup。 */
    executeTraceCleanup(id: string, confirmationDigest: string): Promise<TraceCleanupResult> {
        return this.#traces.executeTraceCleanup(id, confirmationDigest);
    }

    /** 提供导出运行追踪。 */
    exportRunTrace(id: string, includeContent: boolean): Promise<TraceExportDocument> {
        return this.#traces.exportRunTrace(id, includeContent);
    }

    /** 列出运行追踪。 */
    listRunTraces(query: { cursor?: string; sessionId?: string } = {}): Promise<RunTracePage> {
        return this.#traces.listRunTraces(query);
    }

    /** 获取运行追踪。 */
    getRunTrace(id: string, cursor?: string): Promise<RunTraceDetail> {
        return this.#traces.getRunTrace(id, cursor);
    }

    /** 获取运行追踪内容。 */
    getRunTraceContent(
        runId: string,
        spanId: string,
        side: "input" | "output",
    ): Promise<{ value: unknown; policyVersion: string; digest?: string }> {
        return this.#traces.getRunTraceContent(runId, spanId, side);
    }

    /** 获取令牌用量。 */
    getTokenUsage(query: TokenUsageQuery = {}): Promise<TokenUsageReport> {
        return this.#usage.getTokenUsage(query);
    }

    /** 获取防护审计。 */
    getProtectionAudit(
        query: ProtectionAuditQuery = {},
    ): Promise<{ items: ProtectionAuditRecord[]; nextCursor?: string }> {
        return this.#usage.getProtectionAudit(query);
    }

    /** 创建嵌入票据。 */
    createEmbedTicket(targetOrigin: string): Promise<{ ticket: string; expiresAt: string }> {
        return this.#embed.createEmbedTicket(targetOrigin);
    }

    /** 提供exchange嵌入票据。 */
    exchangeEmbedTicket(
        ticket: string,
        origin?: string,
    ): Promise<{ accessCredential: string; expiresIn: number }> {
        return this.#embed.exchangeEmbedTicket(ticket, origin);
    }

    /** 监听运行。 */
    async *watchRun(runId: string, signal?: AbortSignal): AsyncGenerator<AssistantEvent> {
        yield* this.#streaming.watchRun(runId, signal);
    }

    /** 监听运行AG界面。 */
    async *watchRunAgUi(runId: string, signal?: AbortSignal): AsyncGenerator<AgUiEvent> {
        yield* this.#streaming.watchRunAgUi(runId, signal);
    }
}
