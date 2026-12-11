/** AG-UI 事件版 ChatAgentPort，REST 与流式均委托同一 AssistantApiTransport。 */

import type { ExpressionPreferences } from "@assistant/contracts";
import type { CsvDraftRequest } from "./port.js";
import type { RunFeedback } from "../types/resources.js";
import type { SessionPageDto, SessionPageOptions } from "../types/resources.js";
import type { AgUiEvent, ModelDto, ResumeRunRequest } from "@assistant/contracts";
import type { SessionDto, MessageListDto, RunDto, EvidenceDto } from "../types/resources.js";
import type { ChatAgentPort } from "./port.js";
import type { AssistantApiTransport } from "../client/api-transport.js";

type JsonObject = Record<string, unknown>;

/**
 * 供 AG-UI Chat Shell 使用的端口适配器。
 * REST 与凭证行为与 AssistantApiTransport 一致，仅 Run 订阅走 ag-ui/events。
 */
export class AgUiChatAgentPort implements ChatAgentPort<AgUiEvent> {
    /** 批量读取会话中的本人反馈。 */
    sessionFeedback(sessionId: string): Promise<{ items: RunFeedback[] }> {
        return this.transport.sessionFeedback(sessionId);
    }

    /** 读取、保存或撤回当前用户的 Run 反馈。 */
    runFeedback(
        runId: string,
        input?: Pick<RunFeedback, "rating" | "note"> | null,
    ): Promise<RunFeedback | null> {
        return this.transport.runFeedback(runId, input);
    }

    /** 注入已配置的 Transport，不在此层重复实现 HTTP 或 SSE。 */
    constructor(private readonly transport: AssistantApiTransport) {}

    get memory() {
        return this.transport.memory;
    }

    /** 查询当前主体可用的附件类型与大小限制。 */
    attachmentPolicy() {
        return this.transport.attachmentPolicy();
    }

    /** 向指定会话上传附件，可选 AbortSignal 取消上传。 */
    uploadAttachment(sessionId: string, file: File, signal?: AbortSignal) {
        return this.transport.uploadAttachment(sessionId, file, signal);
    }

    /** 移除会话中尚未随消息发送的附件。 */
    removeAttachment(sessionId: string, id: string) {
        return this.transport.removeAttachment(sessionId, id);
    }

    /** 获取附件解析后的文本分段，供预览或引用。 */
    /** 读取、明确保存或删除本人表达偏好。 */
    async expressionPreferences(
        input?: ExpressionPreferences | null,
    ): Promise<ExpressionPreferences | null> {
        return this.transport.expressionPreferences(input);
    }

    csvDraft(sessionId: string, id: string, input: CsvDraftRequest) {
        return this.transport.csvDraft(sessionId, id, input);
    }

    attachmentText(sessionId: string, id: string) {
        return this.transport.attachmentText(sessionId, id);
    }

    /** 下载附件原始二进制内容。 */
    downloadAttachment(sessionId: string, id: string) {
        return this.transport.downloadAttachment(sessionId, id);
    }

    /** 列出当前可用的对话模型。 */
    listModels(): Promise<{ items: ModelDto[] }> {
        return this.transport.listModels();
    }

    /** 列出当前用户的会话摘要。 */
    listSessions(): Promise<{ items: SessionDto[] }> {
        return this.transport.listSessions();
    }

    /** 按游标分页列出会话，适合长列表 Shell。 */
    listSessionPage(options: SessionPageOptions = {}): Promise<SessionPageDto> {
        return this.transport.listSessionPage(options);
    }

    /** 更新会话标题、归档状态或绑定模型。 */
    updateSession(
        id: string,
        input: { title?: string; archived?: boolean; modelId?: string },
    ): Promise<SessionDto> {
        return this.transport.updateSession(id, input);
    }

    /** 删除指定会话。 */
    deleteSession(id: string): Promise<void> {
        return this.transport.deleteSession(id);
    }

    /** 创建 assistant 嵌入或 standalone 独立会话。 */
    createSession(input: {
        title?: string;
        modelId?: string;
        mode: "assistant" | "standalone";
    }): Promise<SessionDto> {
        return this.transport.createSession(input);
    }

    /** 加载会话消息列表及待处理的中断项。 */
    contextUsage(sessionId: string) {
        return this.transport.contextUsage(sessionId);
    }

    listMessages(sessionId: string, options?: SessionPageOptions): Promise<MessageListDto> {
        return this.transport.listMessages(sessionId, options);
    }

    /** 将页面 Context 固化为快照，供 createRun 引用。 */
    createContextSnapshot(
        context: JsonObject,
        mode?: "assistant" | "standalone",
    ): Promise<{ id: string; version: string; capturedAt: string }> {
        return this.transport.createContextSnapshot(context, mode);
    }

    /** 在会话下发起新的 Agent Run。 */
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

    /** 查询 Run 当前状态与错误码。 */
    getRun(runId: string): Promise<RunDto> {
        return this.transport.getRun(runId);
    }

    /** 请求取消进行中的 Run。 */
    cancelRun(runId: string): Promise<{ status: string }> {
        return this.transport.cancelRun(runId);
    }

    /** 从中断恢复 Run，携带用户对工具或表单的决策。 */
    resumeRun(runId: string, input: ResumeRunRequest): Promise<RunDto> {
        return this.transport.resumeRun(runId, input);
    }

    /** 按 opaque reference 解析 Evidence，具体内容由服务端按当前主体鉴权。 */
    resolveEvidence(referenceId: string): Promise<EvidenceDto> {
        return this.transport.resolveEvidence(referenceId);
    }

    /**
     * 满足 ChatAgentPort.watchRun 契约，实际订阅 AG-UI SSE。
     * 平台 AssistantEvent 流请直接使用 AssistantApiTransport.watchRun。
     */
    watchRun(runId: string, signal?: AbortSignal): AsyncGenerator<AgUiEvent> {
        return this.transport.watchRunAgUi(runId, signal);
    }
}
