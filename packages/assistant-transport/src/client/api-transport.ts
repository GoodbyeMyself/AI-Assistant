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

  getSecurityConfiguration(): Promise<SecurityConfiguration> {
    return this.#http.request("/security/configuration", { cache: "no-store" });
  }
  saveSecurityConfiguration(input: SecurityConfiguration): Promise<SecurityConfiguration> {
    return this.#http.request("/security/configuration", {
      method: "PUT",
      body: JSON.stringify(input),
    });
  }
  getSecurityStatus(): Promise<SecurityStatus> {
    return this.#http.request("/security/status", { cache: "no-store" });
  }

  attachmentPolicy(): Promise<AttachmentPolicy> {
    return this.#attachments.attachmentPolicy();
  }

  uploadAttachment(sessionId: string, file: File, signal?: AbortSignal): Promise<AttachmentDto> {
    return this.#attachments.uploadAttachment(sessionId, file, signal);
  }

  removeAttachment(sessionId: string, id: string): Promise<void> {
    return this.#attachments.removeAttachment(sessionId, id);
  }

  attachmentText(sessionId: string, id: string): Promise<{ sections: AttachmentSection[] }> {
    return this.#attachments.attachmentText(sessionId, id);
  }

  downloadAttachment(sessionId: string, id: string): Promise<Blob> {
    return this.#attachments.downloadAttachment(sessionId, id);
  }

  listSessions(): Promise<{ items: SessionDto[] }> {
    return this.#sessions.listSessions();
  }

  listSessionPage(options: SessionPageOptions = {}): Promise<SessionPageDto> {
    return this.#sessions.listSessionPage(options);
  }

  createSession(input: {
    title?: string;
    modelId?: string;
    mode: "assistant" | "standalone";
  }): Promise<SessionDto> {
    return this.#sessions.createSession(input);
  }

  updateSession(
    id: string,
    input: { title?: string; archived?: boolean; modelId?: string },
  ): Promise<SessionDto> {
    return this.#sessions.updateSession(id, input);
  }

  deleteSession(id: string): Promise<void> {
    return this.#sessions.deleteSession(id);
  }

  listMessages(sessionId: string): Promise<MessageListDto> {
    return this.#sessions.listMessages(sessionId);
  }

  createContextSnapshot(
    context: JsonObject,
    mode: "assistant" | "standalone" = "standalone",
  ): Promise<{ id: string; version: string; capturedAt: string }> {
    return this.#runs.createContextSnapshot(context, mode);
  }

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

  getRun(runId: string): Promise<RunDto> {
    return this.#runs.getRun(runId);
  }

  cancelRun(runId: string): Promise<{ status: string }> {
    return this.#runs.cancelRun(runId);
  }

  resumeRun(runId: string, input: ResumeRunRequest): Promise<RunDto> {
    return this.#runs.resumeRun(runId, input);
  }

  resolveEvidence(referenceId: string): Promise<EvidenceDto> {
    return this.#runs.resolveEvidence(referenceId);
  }

  listModels(): Promise<{ items: ModelDto[] }> {
    return this.#models.listModels();
  }

  getModelConfiguration(
    scope: "platform" | "personal" = "platform",
  ): Promise<ModelConfigurationDto> {
    return this.#models.getModelConfiguration(scope);
  }

  saveModel(
    input: ModelInput,
    edit = false,
    scope: "platform" | "personal" = "platform",
  ): Promise<ModelConfigurationDto> {
    return this.#models.saveModel(input, edit, scope);
  }

  testModel(
    id: string,
    revision: number,
    scope: "platform" | "personal" = "platform",
  ): Promise<{ ok: boolean; message: string }> {
    return this.#models.testModel(id, revision, scope);
  }

  listMcpServers(): Promise<{ items: JsonObject[] }> {
    return this.#mcp.listMcpServers();
  }

  getMcpConfiguration(): Promise<McpConfigurationDto> {
    return this.#mcp.getMcpConfiguration();
  }

  saveMcpConnection(input: McpConnectionInput, edit = false): Promise<McpConfigurationDto> {
    return this.#mcp.saveMcpConnection(input, edit);
  }

  testMcpConnection(serverId: string, revision: number): Promise<McpDiscoveryDto> {
    return this.#mcp.testMcpConnection(serverId, revision);
  }

  testMcpSkills(serverId: string, revision: number): Promise<McpSkillDiscoveryDto> {
    return this.#mcp.testMcpSkills(serverId, revision);
  }
  approveMcpSkills(
    serverId: string,
    revision: number,
    discoveryId: string,
    skillNames: string[],
  ): Promise<McpConfigurationDto> {
    return this.#mcp.approveMcpSkills(serverId, revision, discoveryId, skillNames);
  }
  revokeMcpSkills(serverId: string, revision: number): Promise<McpConfigurationDto> {
    return this.#mcp.revokeMcpSkills(serverId, revision);
  }

  approveMcpTools(
    serverId: string,
    revision: number,
    discoveryId: string,
    toolNames: string[],
  ): Promise<McpConfigurationDto> {
    return this.#mcp.approveMcpTools(serverId, revision, discoveryId, toolNames);
  }

  setMcpConnectionEnabled(
    serverId: string,
    revision: number,
    enabled: boolean,
  ): Promise<McpConfigurationDto> {
    return this.#mcp.setMcpConnectionEnabled(serverId, revision, enabled);
  }

  removeMcpConnection(serverId: string, revision: number): Promise<McpConfigurationDto> {
    return this.#mcp.removeMcpConnection(serverId, revision);
  }

  listMcpTools(): Promise<{ items: JsonObject[] }> {
    return this.#mcp.listMcpTools();
  }

  listPlatformExtensions(): Promise<{ items: JsonObject[] }> {
    return this.#mcp.listPlatformExtensions();
  }

  traceOperationsPolicy(): Promise<TraceOperationsPolicy> {
    return this.#traces.traceOperationsPolicy();
  }

  traceMetrics(from?: string, to?: string): Promise<TraceMetrics> {
    return this.#traces.traceMetrics(from, to);
  }

  traceAlerts(): Promise<{ items: TraceAlert[]; truncated: boolean }> {
    return this.#traces.traceAlerts();
  }

  acknowledgeTraceAlert(id: string): Promise<{ status: string }> {
    return this.#traces.acknowledgeTraceAlert(id);
  }

  evaluateTraceAlerts(): Promise<{ healthy: boolean }> {
    return this.#traces.evaluateTraceAlerts();
  }

  traceArchives(cursor?: string): Promise<{ items: TraceArchive[]; nextCursor?: string }> {
    return this.#traces.traceArchives(cursor);
  }

  createTraceArchive(
    runId: string,
    includeContent: boolean,
    requestId: string,
  ): Promise<TraceArchive> {
    return this.#traces.createTraceArchive(runId, includeContent, requestId);
  }

  downloadTraceArchive(id: string): Promise<unknown> {
    return this.#traces.downloadTraceArchive(id);
  }

  purgeTraceArchive(id: string): Promise<{ status: string }> {
    return this.#traces.purgeTraceArchive(id);
  }

  rotateTraceArchive(id: string): Promise<TraceArchive> {
    return this.#traces.rotateTraceArchive(id);
  }

  traceKeyInventory(): Promise<TraceKeyInventory> {
    return this.#traces.traceKeyInventory();
  }

  prepareTraceRotation(): Promise<TraceRotationPlan> {
    return this.#traces.prepareTraceRotation();
  }

  executeTraceRotation(id: string, confirmationDigest: string): Promise<{ rotatedSpans: number }> {
    return this.#traces.executeTraceRotation(id, confirmationDigest);
  }

  traceGovernancePolicy(): Promise<TraceGovernancePolicy> {
    return this.#traces.traceGovernancePolicy();
  }

  previewTraceCleanup(): Promise<TraceCleanupPlan> {
    return this.#traces.previewTraceCleanup();
  }

  executeTraceCleanup(id: string, confirmationDigest: string): Promise<TraceCleanupResult> {
    return this.#traces.executeTraceCleanup(id, confirmationDigest);
  }

  exportRunTrace(id: string, includeContent: boolean): Promise<TraceExportDocument> {
    return this.#traces.exportRunTrace(id, includeContent);
  }

  listRunTraces(query: { cursor?: string; sessionId?: string } = {}): Promise<RunTracePage> {
    return this.#traces.listRunTraces(query);
  }

  getRunTrace(id: string, cursor?: string): Promise<RunTraceDetail> {
    return this.#traces.getRunTrace(id, cursor);
  }

  getRunTraceContent(
    runId: string,
    spanId: string,
    side: "input" | "output",
  ): Promise<{ value: unknown; policyVersion: string; digest?: string }> {
    return this.#traces.getRunTraceContent(runId, spanId, side);
  }

  getTokenUsage(query: TokenUsageQuery = {}): Promise<TokenUsageReport> {
    return this.#usage.getTokenUsage(query);
  }

  getProtectionAudit(
    query: ProtectionAuditQuery = {},
  ): Promise<{ items: ProtectionAuditRecord[]; nextCursor?: string }> {
    return this.#usage.getProtectionAudit(query);
  }

  createEmbedTicket(targetOrigin: string): Promise<{ ticket: string; expiresAt: string }> {
    return this.#embed.createEmbedTicket(targetOrigin);
  }

  exchangeEmbedTicket(
    ticket: string,
    origin?: string,
  ): Promise<{ accessCredential: string; expiresIn: number }> {
    return this.#embed.exchangeEmbedTicket(ticket, origin);
  }

  async *watchRun(runId: string, signal?: AbortSignal): AsyncGenerator<AssistantEvent> {
    yield* this.#streaming.watchRun(runId, signal);
  }

  async *watchRunAgUi(runId: string, signal?: AbortSignal): AsyncGenerator<AgUiEvent> {
    yield* this.#streaming.watchRunAgUi(runId, signal);
  }
}
