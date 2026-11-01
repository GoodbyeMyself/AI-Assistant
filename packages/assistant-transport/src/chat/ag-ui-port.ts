import type { SessionPageDto, SessionPageOptions } from "../types/resources.js";
import type { AgUiEvent, ModelDto, ResumeRunRequest } from "@assistant/contracts";
import type { SessionDto, MessageListDto, RunDto, EvidenceDto } from "../types/resources.js";
import type { ChatAgentPort } from "./port.js";
import type { AssistantApiTransport } from "../client/api-transport.js";

type JsonObject = Record<string, unknown>;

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

  listSessionPage(options: SessionPageOptions = {}): Promise<SessionPageDto> {
    return this.transport.listSessionPage(options);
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
