/** 端口模块，负责 src/chat 下的实现。 */

import type { SessionPageDto, SessionPageOptions } from "../types/resources.js";
import type {
    AssistantEvent,
    AttachmentPolicy,
    AttachmentDto,
    AttachmentSection,
    ModelDto,
    ResumeRunRequest,
} from "@assistant/contracts";
import type { SessionDto, MessageListDto, RunDto, EvidenceDto } from "../types/resources.js";

type JsonObject = Record<string, unknown>;

/** Chat Shell 所需的最小端口；管理页面 API 不进入该边界。 */
export interface ChatAgentPort<TEvent> {
    attachmentPolicy?(): Promise<AttachmentPolicy>;
    uploadAttachment?(sessionId: string, file: File, signal?: AbortSignal): Promise<AttachmentDto>;
    removeAttachment?(sessionId: string, id: string): Promise<void>;
    attachmentText?(sessionId: string, id: string): Promise<{ sections: AttachmentSection[] }>;
    downloadAttachment?(sessionId: string, id: string): Promise<Blob>;
    listSessions(): Promise<{ items: SessionDto[] }>;
    listSessionPage(options?: SessionPageOptions): Promise<SessionPageDto>;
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
