/** AG界面端口模块，负责 src/chat 下的实现。 */

import type { SessionPageDto, SessionPageOptions } from "../types/resources.js";
import type { AgUiEvent, ModelDto, ResumeRunRequest } from "@assistant/contracts";
import type { SessionDto, MessageListDto, RunDto, EvidenceDto } from "../types/resources.js";
import type { ChatAgentPort } from "./port.js";
import type { AssistantApiTransport } from "../client/api-transport.js";

type JsonObject = Record<string, unknown>;

/** AG-UI 事件版本的 Chat 端口；REST 资源操作继续复用同一受控 Transport。 */
export class AgUiChatAgentPort implements ChatAgentPort<AgUiEvent> {
    /** 初始化实例依赖与状态。 */
    constructor(private readonly transport: AssistantApiTransport) {}

    /** 提供附件策略。 */
    attachmentPolicy() {
        return this.transport.attachmentPolicy();
    }

    /** 提供upload附件。 */
    uploadAttachment(sessionId: string, file: File, signal?: AbortSignal) {
        return this.transport.uploadAttachment(sessionId, file, signal);
    }

    /** 移除附件。 */
    removeAttachment(sessionId: string, id: string) {
        return this.transport.removeAttachment(sessionId, id);
    }

    /** 提供附件文本。 */
    attachmentText(sessionId: string, id: string) {
        return this.transport.attachmentText(sessionId, id);
    }

    /** 提供download附件。 */
    downloadAttachment(sessionId: string, id: string) {
        return this.transport.downloadAttachment(sessionId, id);
    }

    /** 列出模型。 */
    listModels(): Promise<{ items: ModelDto[] }> {
        return this.transport.listModels();
    }

    /** 列出会话。 */
    listSessions(): Promise<{ items: SessionDto[] }> {
        return this.transport.listSessions();
    }

    /** 列出会话分页。 */
    listSessionPage(options: SessionPageOptions = {}): Promise<SessionPageDto> {
        return this.transport.listSessionPage(options);
    }

    /** 更新会话。 */
    updateSession(
        id: string,
        input: { title?: string; archived?: boolean; modelId?: string },
    ): Promise<SessionDto> {
        return this.transport.updateSession(id, input);
    }

    /** 删除会话。 */
    deleteSession(id: string): Promise<void> {
        return this.transport.deleteSession(id);
    }

    /** 创建会话。 */
    createSession(input: {
        title?: string;
        modelId?: string;
        mode: "assistant" | "standalone";
    }): Promise<SessionDto> {
        return this.transport.createSession(input);
    }

    /** 列出消息。 */
    listMessages(sessionId: string): Promise<MessageListDto> {
        return this.transport.listMessages(sessionId);
    }

    /** 创建上下文快照。 */
    createContextSnapshot(
        context: JsonObject,
        mode?: "assistant" | "standalone",
    ): Promise<{ id: string; version: string; capturedAt: string }> {
        return this.transport.createContextSnapshot(context, mode);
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
        return this.transport.createRun(sessionId, input);
    }

    /** 获取运行。 */
    getRun(runId: string): Promise<RunDto> {
        return this.transport.getRun(runId);
    }

    /** 取消运行。 */
    cancelRun(runId: string): Promise<{ status: string }> {
        return this.transport.cancelRun(runId);
    }

    /** 提供恢复运行。 */
    resumeRun(runId: string, input: ResumeRunRequest): Promise<RunDto> {
        return this.transport.resumeRun(runId, input);
    }

    /** 解析证据。 */
    resolveEvidence(referenceId: string): Promise<EvidenceDto> {
        return this.transport.resolveEvidence(referenceId);
    }

    /** 监听运行。 */
    watchRun(runId: string, signal?: AbortSignal): AsyncGenerator<AgUiEvent> {
        return this.transport.watchRunAgUi(runId, signal);
    }
}
