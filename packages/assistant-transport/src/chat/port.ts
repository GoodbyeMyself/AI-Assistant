/** Chat Shell 与 SDK 共用的传输端口类型；不含管理台专用 API。 */

import type { ContextUsageDto } from "@assistant/contracts";
import type { MemoryClient, ExpressionPreferences } from "@assistant/contracts";
import type { RunFeedback, SessionPageDto, SessionPageOptions } from "../types/resources.js";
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

/**
 * Chat Shell 所需的最小传输契约。
 * 管理台、MCP 治理与追踪等 API 不在此边界内；TEvent 由实现决定（如 AssistantEvent、AgUiEvent）。
 */
export interface ChatAgentPort<TEvent> {
    /** 批量读取会话中的本人反馈。 */
    sessionFeedback?(sessionId: string): Promise<{ items: RunFeedback[] }>;

    /** 读取、保存或撤回当前用户的 Run 反馈。 */
    runFeedback?(
        runId: string,
        input?: Pick<RunFeedback, "rating" | "note"> | null,
    ): Promise<RunFeedback | null>;

    /** 可选：查询当前主体可用的附件策略。 */
    attachmentPolicy?(): Promise<AttachmentPolicy>;

    /** 可选：向会话上传附件。 */
    uploadAttachment?(sessionId: string, file: File, signal?: AbortSignal): Promise<AttachmentDto>;

    /** 可选：删除会话内未发送的附件。 */
    removeAttachment?(sessionId: string, id: string): Promise<void>;

    /** 可选：获取附件解析后的文本分段。 */
    attachmentText?(sessionId: string, id: string): Promise<{ sections: AttachmentSection[] }>;

    readonly memory?: MemoryClient;
    expressionPreferences?(
        input?: ExpressionPreferences | null,
    ): Promise<ExpressionPreferences | null>;

    csvDraft?(sessionId: string, id: string, input: CsvDraftRequest): Promise<CsvDraftView>;

    /** 可选：下载附件原始内容。 */
    downloadAttachment?(sessionId: string, id: string): Promise<Blob>;

    /** 列出当前用户的会话摘要。 */
    listSessions(): Promise<{ items: SessionDto[] }>;

    /** 游标分页列出会话。 */
    listSessionPage(options?: SessionPageOptions): Promise<SessionPageDto>;

    /** 可选：列出 Shell 可选用的对话模型。 */
    listModels?(): Promise<{ items: ModelDto[] }>;

    /** 创建 assistant 嵌入或 standalone 会话。 */
    createSession(input: {
        title?: string;
        modelId?: string;
        mode: "assistant" | "standalone";
    }): Promise<SessionDto>;

    /** 更新标题、归档状态或绑定模型。 */
    updateSession(
        id: string,
        input: { title?: string; archived?: boolean; modelId?: string },
    ): Promise<SessionDto>;

    /** 删除指定会话。 */
    deleteSession(id: string): Promise<void>;

    /** 加载消息及待处理的中断项。 */
    contextUsage?(sessionId: string): Promise<ContextUsageDto>;

    listMessages(sessionId: string, options?: SessionPageOptions): Promise<MessageListDto>;

    /** 固化页面 Context，返回快照 ID 供 createRun 使用。 */
    createContextSnapshot(
        context: JsonObject,
        mode?: "assistant" | "standalone",
    ): Promise<{ id: string; version: string; capturedAt: string }>;

    /** 在会话下发起 Run；clientRequestId 用于幂等与去重。 */
    createRun(
        sessionId: string,
        input: {
            message: string;
            contextSnapshotId: string;
            clientRequestId: string;
            attachmentIds?: string[];
        },
    ): Promise<RunDto>;

    /** 查询 Run 状态。 */
    getRun(runId: string): Promise<RunDto>;

    /** 请求取消进行中的 Run。 */
    cancelRun(runId: string): Promise<{ status: string }>;

    /** 从中断恢复 Run，携带用户对工具或表单的决策。 */
    resumeRun(runId: string, input: ResumeRunRequest): Promise<RunDto>;

    /** 解析 Evidence 引用；具体内容由服务端按当前主体鉴权。 */
    resolveEvidence(referenceId: string): Promise<EvidenceDto>;

    /** 订阅 Run 事件流；传入 AbortSignal 可中止消费。 */
    watchRun(runId: string, signal?: AbortSignal): AsyncGenerator<TEvent>;
}

/** 使用平台 AssistantEvent 的 Chat 端口类型别名。 */
export type AssistantChatAgentPort = ChatAgentPort<AssistantEvent>;

export type CsvDraftRequest = { runId: string } & (
    | { serverId: string; toolName: string; version?: number; confirmationId?: string }
    | { version: number; edits: Record<string, { value: string; reason: string }> }
);

export interface CsvDraftView {
    version: number;
    fields: Array<{
        key: string;
        value: string;
        source: { raw: string; startLine: number; endLine: number } | null;
    }>;
    preflight?: { confirmationId: string; arguments: Record<string, unknown> };
    submission?: "unknown" | "succeeded";
}
