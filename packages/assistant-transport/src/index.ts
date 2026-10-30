import {
  agUiEventSchema,
  assistantEventSchema,
  getAgUiEventCursor,
  type AgUiEvent,
  type AssistantEvent,
  type AssistantView,
  type A2uiForm,
  type ResumeRunRequest,
  type McpConfigurationDto,
  type McpConnectionInput,
  type McpDiscoveryDto,
  type ModelDto,
  type ModelInput,
  type ModelConfigurationDto,
  type TokenUsageQuery,
  type TokenUsageReport,
  attachmentPolicySchema,
  attachmentDtoSchema,
  type AttachmentPolicy,
  type AttachmentDto,
  type AttachmentSummary,
  type AttachmentSection,
  type RunTracePage,
  type RunTraceDetail,
  type TraceGovernancePolicy,
  type TraceCleanupPlan,
  type TraceCleanupResult,
  type TraceExportDocument,
  type TraceOperationsPolicy,
  type TraceMetrics,
  type TraceAlert,
  type TraceArchive,
  type TraceKeyInventory,
  type TraceRotationPlan,
} from "@assistant/contracts";

export interface SessionDto {
  id: string;
  title: string;
  modelId?: string;
  mode: "assistant" | "standalone";
  status: "active" | "archived" | "deleted";
  createdAt: string;
}

export interface ProtectionAuditRecord {
  id: string;
  timestamp: string;
  tool: string;
  policyDigest: string;
  status: "processed" | "blocked";
  removed: number;
  masked: number;
  actorRef: string;
}
export interface ProtectionAuditQuery {
  limit?: number;
  before?: string;
  tool?: string;
  status?: "processed" | "blocked";
  from?: string;
  to?: string;
}

export interface MessageDto {
  /** Public metadata only; no tool arguments, results or internal prompts. */
  executionEvents?: readonly AssistantEvent[];
  executionRecorded?: boolean;
  runStatus?: RunDto["status"];
  attachments?: readonly AttachmentSummary[];
  id: string;
  sessionId: string;
  runId: string;
  role: "user" | "assistant";
  content: string;
  evidenceRefs: readonly string[];
  createdAt: string;
  views?: readonly AssistantView[];
}

export interface PendingInterruptDto {
  id: string;
  runId: string;
  reason: string;
  message?: string;
  expiresAt?: string;
  form?: A2uiForm;
}

export interface MessageListDto {
  items: MessageDto[];
  pendingInterrupts?: PendingInterruptDto[];
}

export interface RunDto {
  id?: string;
  runId?: string;
  sessionId: string;
  status: "queued" | "running" | "interrupted" | "completed" | "failed" | "cancelled";
  eventsUrl?: string;
  agUiEventsUrl?: string;
  errorCode?: string;
}

export interface EvidenceDto {
  referenceId: string;
  source: { type: string; id?: string; name?: string; title?: string };
  collectedAt?: string;
  dataScope?: Record<string, unknown>;
  execution?: {
    serverId: string;
    toolName: string;
    schemaDigest: string;
    resultDigest: string;
    sensitivePolicyVersion?: string;
  };
  verification?: "matched";
  verifiedAt?: string;
  result?: Record<string, unknown>;
  scope?: Record<string, unknown>;
  timeRange?: Record<string, unknown>;
  methodology?: string;
  retrievedAt?: string;
}

export class AssistantApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly traceId?: string,
  ) {
    super(message);
  }
}

export interface AssistantTransportOptions {
  apiBaseUrl?: string;
  getAccessCredential: () => string | Promise<string>;
  /** Called once when the API returns 401; may refresh credentials before a single retry. */
  onUnauthenticated?: () => void | Promise<void>;
  fetchImpl?: typeof fetch;
  reconnectAttempts?: number;
}

/** Chat Shell 所需的最小端口；管理页面 API 不进入该边界。 */
export interface ChatAgentPort<TEvent> {
  attachmentPolicy?(): Promise<AttachmentPolicy>;
  uploadAttachment?(sessionId: string, file: File, signal?: AbortSignal): Promise<AttachmentDto>;
  removeAttachment?(sessionId: string, id: string): Promise<void>;
  attachmentText?(sessionId: string, id: string): Promise<{ sections: AttachmentSection[] }>;
  downloadAttachment?(sessionId: string, id: string): Promise<Blob>;
  listSessions(): Promise<{ items: SessionDto[] }>;
  listModels?(): Promise<{ items: ModelDto[] }>;
  createSession(input: {
    title?: string;
    modelId?: string;
    mode: "assistant" | "standalone";
  }): Promise<SessionDto>;
  updateSession(
    id: string,
    input: { title?: string; archived?: boolean; modelId?: string },
  ): Promise<SessionDto>;
  deleteSession(id: string): Promise<void>;
  listMessages(sessionId: string): Promise<MessageListDto>;
  createContextSnapshot(
    context: JsonObject,
    mode?: "assistant" | "standalone",
  ): Promise<{ id: string; version: string; capturedAt: string }>;
  createRun(
    sessionId: string,
    input: {
      message: string;
      contextSnapshotId: string;
      clientRequestId: string;
      attachmentIds?: string[];
    },
  ): Promise<RunDto>;
  getRun(runId: string): Promise<RunDto>;
  cancelRun(runId: string): Promise<{ status: string }>;
  resumeRun(runId: string, input: ResumeRunRequest): Promise<RunDto>;
  resolveEvidence(referenceId: string): Promise<EvidenceDto>;
  watchRun(runId: string, signal?: AbortSignal): AsyncGenerator<TEvent>;
}

export type AssistantChatAgentPort = ChatAgentPort<AssistantEvent>;

type JsonObject = Record<string, unknown>;

const terminalStatuses = new Set(["interrupted", "completed", "failed", "cancelled"]);

export class AssistantApiTransport implements ChatAgentPort<AssistantEvent> {
  readonly #baseUrl: string;
  readonly #credential: AssistantTransportOptions["getAccessCredential"];
  readonly #onUnauthenticated: AssistantTransportOptions["onUnauthenticated"];
  readonly #fetch: typeof fetch;
  readonly #reconnectAttempts: number;

  constructor(options: AssistantTransportOptions) {
    this.#baseUrl = (options.apiBaseUrl ?? "/api/v1").replace(/\/$/, "");
    this.#credential = options.getAccessCredential;
    this.#onUnauthenticated = options.onUnauthenticated;
    this.#fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.#reconnectAttempts = options.reconnectAttempts ?? 2;
  }

  async attachmentPolicy(): Promise<AttachmentPolicy> {
    return attachmentPolicySchema.parse(await this.#request("/attachments/policy"));
  }
  async uploadAttachment(
    sessionId: string,
    file: File,
    signal?: AbortSignal,
  ): Promise<AttachmentDto> {
    return attachmentDtoSchema.parse(
      await this.#request(
        `/sessions/${encodeURIComponent(sessionId)}/attachments`,
        {
          method: "POST",
          body: file,
          headers: {
            "content-type": "application/octet-stream",
            "x-file-name": encodeURIComponent(file.name),
          },
          ...(signal ? { signal } : {}),
        },
        false,
      ),
    );
  }
  removeAttachment(sessionId: string, id: string): Promise<void> {
    return this.#request(
      `/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  }
  attachmentText(sessionId: string, id: string): Promise<{ sections: AttachmentSection[] }> {
    return this.#request(
      `/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(id)}/text`,
    );
  }
  async downloadAttachment(sessionId: string, id: string): Promise<Blob> {
    const token = await this.#credential();
    const response = await this.#fetch(
      `${this.#baseUrl}/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(id)}/content`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    if (!response.ok) await this.#throwResponse(response);
    return response.blob();
  }
  listSessions(): Promise<{ items: SessionDto[] }> {
    return this.#request("/sessions");
  }

  createSession(input: {
    title?: string;
    modelId?: string;
    mode: "assistant" | "standalone";
  }): Promise<SessionDto> {
    return this.#request("/sessions", { method: "POST", body: JSON.stringify(input) });
  }

  updateSession(
    id: string,
    input: { title?: string; archived?: boolean; modelId?: string },
  ): Promise<SessionDto> {
    return this.#request(`/sessions/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  }

  deleteSession(id: string): Promise<void> {
    return this.#request(`/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  traceOperationsPolicy(): Promise<TraceOperationsPolicy> {
    return this.#request("/trace-operations/policy");
  }
  traceMetrics(from?: string, to?: string): Promise<TraceMetrics> {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    return this.#request(`/trace-operations/metrics?${q}`);
  }
  traceAlerts(): Promise<{ items: TraceAlert[]; truncated: boolean }> {
    return this.#request("/trace-operations/alerts");
  }
  acknowledgeTraceAlert(id: string): Promise<{ status: string }> {
    return this.#request(`/trace-operations/alerts/${encodeURIComponent(id)}/ack`, {
      method: "POST",
    });
  }
  evaluateTraceAlerts(): Promise<{ healthy: boolean }> {
    return this.#request("/trace-operations/evaluate", { method: "POST" });
  }
  traceArchives(cursor?: string): Promise<{ items: TraceArchive[]; nextCursor?: string }> {
    return this.#request(
      `/trace-operations/archives${cursor ? "?cursor=" + encodeURIComponent(cursor) : ""}`,
    );
  }
  createTraceArchive(
    runId: string,
    includeContent: boolean,
    requestId: string,
  ): Promise<TraceArchive> {
    return this.#request("/trace-operations/archives", {
      method: "POST",
      body: JSON.stringify({ runId, includeContent, requestId }),
    });
  }
  downloadTraceArchive(id: string): Promise<unknown> {
    return this.#request(`/trace-operations/archives/${encodeURIComponent(id)}/document`);
  }
  purgeTraceArchive(id: string): Promise<{ status: string }> {
    return this.#request(`/trace-operations/archives/${encodeURIComponent(id)}/purge`, {
      method: "POST",
      body: JSON.stringify({ confirm: id }),
    });
  }
  rotateTraceArchive(id: string): Promise<TraceArchive> {
    return this.#request(`/trace-operations/archives/${encodeURIComponent(id)}/rotate`, {
      method: "POST",
    });
  }
  traceKeyInventory(): Promise<TraceKeyInventory> {
    return this.#request("/trace-operations/keys");
  }
  prepareTraceRotation(): Promise<TraceRotationPlan> {
    return this.#request("/trace-operations/keys/preview", { method: "POST" });
  }
  executeTraceRotation(id: string, confirmationDigest: string): Promise<{ rotatedSpans: number }> {
    return this.#request(`/trace-operations/keys/${encodeURIComponent(id)}/execute`, {
      method: "POST",
      body: JSON.stringify({ confirmationDigest }),
    });
  }

  traceGovernancePolicy(): Promise<TraceGovernancePolicy> {
    return this.#request("/run-traces/policy");
  }
  previewTraceCleanup(): Promise<TraceCleanupPlan> {
    return this.#request("/run-traces/retention/preview", { method: "POST" });
  }
  executeTraceCleanup(id: string, confirmationDigest: string): Promise<TraceCleanupResult> {
    return this.#request(`/run-traces/retention/${encodeURIComponent(id)}/execute`, {
      method: "POST",
      body: JSON.stringify({ confirmationDigest }),
    });
  }
  exportRunTrace(id: string, includeContent: boolean): Promise<TraceExportDocument> {
    return this.#request(`/run-traces/${encodeURIComponent(id)}/export`, {
      method: "POST",
      body: JSON.stringify({ includeContent }),
    });
  }

  listRunTraces(query: { cursor?: string; sessionId?: string } = {}): Promise<RunTracePage> {
    const params = new URLSearchParams();
    if (query.cursor) params.set("cursor", query.cursor);
    if (query.sessionId) params.set("sessionId", query.sessionId);
    return this.#request(`/run-traces?${params}`);
  }

  getRunTrace(id: string, cursor?: string): Promise<RunTraceDetail> {
    return this.#request(
      `/run-traces/${encodeURIComponent(id)}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
    );
  }

  getRunTraceContent(
    runId: string,
    spanId: string,
    side: "input" | "output",
  ): Promise<{ value: unknown; policyVersion: string; digest?: string }> {
    return this.#request(
      `/run-traces/${encodeURIComponent(runId)}/spans/${encodeURIComponent(spanId)}/${side}`,
    );
  }

  listMessages(sessionId: string): Promise<MessageListDto> {
    return this.#request(`/sessions/${encodeURIComponent(sessionId)}/messages`);
  }

  createContextSnapshot(
    context: JsonObject,
    mode: "assistant" | "standalone" = "standalone",
  ): Promise<{ id: string; version: string; capturedAt: string }> {
    return this.#request("/context/snapshots", {
      method: "POST",
      headers: { "x-assistant-mode": mode },
      body: JSON.stringify(context),
    });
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
    return this.#request(`/sessions/${encodeURIComponent(sessionId)}/runs`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  getRun(runId: string): Promise<RunDto> {
    return this.#request(`/runs/${encodeURIComponent(runId)}`);
  }

  cancelRun(runId: string): Promise<{ status: string }> {
    return this.#request(`/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" });
  }

  resumeRun(runId: string, input: ResumeRunRequest): Promise<RunDto> {
    return this.#request(`/runs/${encodeURIComponent(runId)}/resume`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  resolveEvidence(referenceId: string): Promise<EvidenceDto> {
    return this.#request(`/evidence/${encodeURIComponent(referenceId)}`);
  }

  getTokenUsage(query: TokenUsageQuery = {}): Promise<TokenUsageReport> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
      if (value !== undefined) params.set(key, String(value));
    return this.#request("/usage/tokens?" + params.toString());
  }

  getProtectionAudit(
    query: ProtectionAuditQuery = {},
  ): Promise<{ items: ProtectionAuditRecord[]; nextCursor?: string }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
      if (value !== undefined) params.set(key, String(value));
    return this.#request("/mcp/protection-audit?" + params.toString());
  }

  listModels(): Promise<{ items: ModelDto[] }> {
    return this.#request("/models");
  }

  getModelConfiguration(): Promise<ModelConfigurationDto> {
    return this.#request("/models/configuration");
  }
  saveModel(input: ModelInput, edit = false): Promise<ModelConfigurationDto> {
    return this.#request(
      "/models/configuration" + (edit ? "/" + encodeURIComponent(input.id) : ""),
      { method: edit ? "PUT" : "POST", body: JSON.stringify(input) },
    );
  }
  testModel(id: string, revision: number): Promise<{ ok: boolean; message: string }> {
    return this.#request("/models/configuration/" + encodeURIComponent(id) + "/test", {
      method: "POST",
      body: JSON.stringify({ revision }),
    });
  }
  listMcpServers(): Promise<{ items: JsonObject[] }> {
    return this.#request("/mcp/servers");
  }

  getMcpConfiguration(): Promise<McpConfigurationDto> {
    return this.#request("/mcp/connections");
  }

  saveMcpConnection(input: McpConnectionInput, edit = false): Promise<McpConfigurationDto> {
    return this.#request(
      `/mcp/connections${edit ? `/${encodeURIComponent(input.serverId)}` : ""}`,
      { method: edit ? "PUT" : "POST", body: JSON.stringify(input) },
    );
  }

  testMcpConnection(serverId: string, revision: number): Promise<McpDiscoveryDto> {
    return this.#request(`/mcp/connections/${encodeURIComponent(serverId)}/test`, {
      method: "POST",
      body: JSON.stringify({ revision }),
    });
  }

  approveMcpTools(
    serverId: string,
    revision: number,
    discoveryId: string,
    toolNames: string[],
  ): Promise<McpConfigurationDto> {
    return this.#request(`/mcp/connections/${encodeURIComponent(serverId)}/approval`, {
      method: "POST",
      body: JSON.stringify({ revision, discoveryId, toolNames }),
    });
  }

  setMcpConnectionEnabled(
    serverId: string,
    revision: number,
    enabled: boolean,
  ): Promise<McpConfigurationDto> {
    return this.#request(`/mcp/connections/${encodeURIComponent(serverId)}/state`, {
      method: "POST",
      body: JSON.stringify({ revision, enabled }),
    });
  }

  removeMcpConnection(serverId: string, revision: number): Promise<McpConfigurationDto> {
    return this.#request(`/mcp/connections/${encodeURIComponent(serverId)}`, {
      method: "DELETE",
      body: JSON.stringify({ revision }),
    });
  }

  listMcpTools(): Promise<{ items: JsonObject[] }> {
    return this.#request("/mcp/tools");
  }

  listPlatformExtensions(): Promise<{ items: JsonObject[] }> {
    return this.#request("/platform/extensions");
  }

  createEmbedTicket(targetOrigin: string): Promise<{ ticket: string; expiresAt: string }> {
    return this.#request("/embed/tickets", {
      method: "POST",
      body: JSON.stringify({ targetOrigin }),
    });
  }

  async exchangeEmbedTicket(
    ticket: string,
    origin?: string,
  ): Promise<{ accessCredential: string; expiresIn: number }> {
    const response = await this.#fetch(`${this.#baseUrl}/embed/exchange`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        ...(origin === undefined ? {} : { origin }),
      },
      body: JSON.stringify({ ticket }),
    });
    if (!response.ok) await this.#throwResponse(response);
    return (await response.json()) as { accessCredential: string; expiresIn: number };
  }

  async *watchRun(runId: string, signal?: AbortSignal): AsyncGenerator<AssistantEvent> {
    let cursor: string | undefined;
    let attempt = 0;
    const seen = new Set<string>();
    while (!signal?.aborted) {
      try {
        for await (const event of this.#stream(
          runId,
          "events",
          cursor,
          assistantEventSchema,
          signal,
        )) {
          cursor = event.eventId;
          if (seen.has(event.eventId)) continue;
          seen.add(event.eventId);
          yield event;
          if (event.type.startsWith("run.") && event.type !== "run.started") return;
        }
        return;
      } catch (error) {
        if (signal?.aborted) return;
        const run = await this.getRun(runId);
        if (terminalStatuses.has(run.status)) return;
        if (attempt >= this.#reconnectAttempts) throw error;
        attempt += 1;
      }
    }
  }

  async *watchRunAgUi(runId: string, signal?: AbortSignal): AsyncGenerator<AgUiEvent> {
    let cursor: string | undefined;
    let attempt = 0;
    const seen = new Set<string>();
    while (!signal?.aborted) {
      try {
        for await (const event of this.#stream(
          runId,
          "ag-ui/events",
          cursor,
          agUiEventSchema,
          signal,
        )) {
          cursor = getAgUiEventCursor(event);
          if (seen.has(cursor)) continue;
          seen.add(cursor);
          yield event;
          const eventType = String(event.type);
          if (eventType === "RUN_FINISHED" || eventType === "RUN_ERROR") return;
        }
        return;
      } catch (error) {
        if (signal?.aborted) return;
        const run = await this.getRun(runId);
        if (terminalStatuses.has(run.status)) return;
        if (attempt >= this.#reconnectAttempts) throw error;
        attempt += 1;
      }
    }
  }

  async *#stream<T>(
    runId: string,
    path: "events" | "ag-ui/events",
    cursor: string | undefined,
    schema: { parse(value: unknown): T },
    signal: AbortSignal | undefined,
  ): AsyncGenerator<T> {
    const token = await this.#credential();
    const response = await this.#fetch(
      `${this.#baseUrl}/runs/${encodeURIComponent(runId)}/${path}`,
      {
        headers: {
          authorization: `Bearer ${token}`,
          accept: "text/event-stream",
          ...(cursor === undefined ? {} : { "last-event-id": cursor }),
        },
        ...(signal === undefined ? {} : { signal }),
      },
    );
    if (!response.ok || response.body === null) await this.#throwResponse(response);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const data = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (data.length > 0) yield schema.parse(JSON.parse(data) as unknown);
      }
      if (done) break;
    }
  }

  async #request<T>(path: string, init: RequestInit = {}, allowAuthRetry = true): Promise<T> {
    const token = await this.#credential();
    const response = await this.#fetch(`${this.#baseUrl}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        ...init.headers,
      },
    });
    if (response.status === 401 && allowAuthRetry && this.#onUnauthenticated !== undefined) {
      await this.#onUnauthenticated();
      return this.#request(path, init, false);
    }
    if (!response.ok) await this.#throwResponse(response);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  async #throwResponse(response: Response): Promise<never> {
    const payload = (await response.json().catch(() => ({}))) as JsonObject;
    throw new AssistantApiError(
      response.status,
      typeof payload["code"] === "string" ? payload["code"] : "HTTP_ERROR",
      typeof payload["message"] === "string" ? payload["message"] : "Request failed.",
      typeof payload["traceId"] === "string" ? payload["traceId"] : undefined,
    );
  }
}

/** AG-UI 事件版本的 Chat 端口；REST 资源操作继续复用同一受控 Transport。 */
export class AgUiChatAgentPort implements ChatAgentPort<AgUiEvent> {
  constructor(private readonly transport: AssistantApiTransport) {}

  attachmentPolicy() {
    return this.transport.attachmentPolicy();
  }
  uploadAttachment(sessionId: string, file: File, signal?: AbortSignal) {
    return this.transport.uploadAttachment(sessionId, file, signal);
  }
  removeAttachment(sessionId: string, id: string) {
    return this.transport.removeAttachment(sessionId, id);
  }
  attachmentText(sessionId: string, id: string) {
    return this.transport.attachmentText(sessionId, id);
  }
  downloadAttachment(sessionId: string, id: string) {
    return this.transport.downloadAttachment(sessionId, id);
  }
  listModels(): Promise<{ items: ModelDto[] }> {
    return this.transport.listModels();
  }

  listSessions(): Promise<{ items: SessionDto[] }> {
    return this.transport.listSessions();
  }

  updateSession(
    id: string,
    input: { title?: string; archived?: boolean; modelId?: string },
  ): Promise<SessionDto> {
    return this.transport.updateSession(id, input);
  }

  deleteSession(id: string): Promise<void> {
    return this.transport.deleteSession(id);
  }

  createSession(input: {
    title?: string;
    modelId?: string;
    mode: "assistant" | "standalone";
  }): Promise<SessionDto> {
    return this.transport.createSession(input);
  }

  listMessages(sessionId: string): Promise<MessageListDto> {
    return this.transport.listMessages(sessionId);
  }

  createContextSnapshot(
    context: JsonObject,
    mode?: "assistant" | "standalone",
  ): Promise<{ id: string; version: string; capturedAt: string }> {
    return this.transport.createContextSnapshot(context, mode);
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
    return this.transport.createRun(sessionId, input);
  }

  getRun(runId: string): Promise<RunDto> {
    return this.transport.getRun(runId);
  }

  cancelRun(runId: string): Promise<{ status: string }> {
    return this.transport.cancelRun(runId);
  }

  resumeRun(runId: string, input: ResumeRunRequest): Promise<RunDto> {
    return this.transport.resumeRun(runId, input);
  }

  resolveEvidence(referenceId: string): Promise<EvidenceDto> {
    return this.transport.resolveEvidence(referenceId);
  }

  watchRun(runId: string, signal?: AbortSignal): AsyncGenerator<AgUiEvent> {
    return this.transport.watchRunAgUi(runId, signal);
  }
}
