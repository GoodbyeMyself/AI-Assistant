/** 工作区输入区装配；保留会话 key、隐藏挂载和共享 Composer 的所有状态边界。 */
import type { ChatAgentPort, SessionDto } from "@assistant/assistant-transport";
import type {
    AgUiEvent,
    AttachmentPolicy,
    AttachmentSummary,
    ModelDto,
} from "@assistant/contracts";
import type { Dispatch, SetStateAction } from "react";
import { MemoryToolbar } from "../memory/MemoryPanels.js";
import { ExpressionPreferencesSettings } from "../ExpressionPreferencesSettings.js";
import type { SessionAction } from "../sessions/SessionActionDialog.js";
import { ChatComposer } from "./ChatComposer.js";
import { ChatModelSelect } from "./ChatModelSelect.js";

interface WorkspaceComposerProps {
    memoryQuote?: { value: string } | undefined;
    compact: boolean;
    transport: ChatAgentPort<AgUiEvent>;
    activeSessionId: string | undefined;
    activeRunId: string | undefined;
    conversationView: "conversation" | "trajectory";
    hasPendingApproval: boolean;
    archiveBusy: boolean;
    modelBusy: boolean;
    modelsLoaded: boolean;
    models: ModelDto[];
    sessions: SessionDto[];
    sessionAction: SessionAction | undefined;
    loading: boolean;
    sessionBusy: boolean;
    attachmentPolicy: AttachmentPolicy | undefined;
    composerObjectName: string;
    setModels: Dispatch<SetStateAction<ModelDto[]>>;
    setSessions: Dispatch<SetStateAction<SessionDto[]>>;
    setModelBusy: (busy: boolean) => void;
    setError: (error: string | undefined) => void;
    submit: (message: string, files?: AttachmentSummary[]) => Promise<boolean>;
    cancel: () => void;
}

/** 无状态装配模型、偏好与附件插槽；轨迹模式只隐藏输入区，保留草稿挂载。 */
export function WorkspaceComposer({
    memoryQuote,
    compact,
    transport,
    activeSessionId,
    activeRunId,
    conversationView,
    hasPendingApproval,
    archiveBusy,
    modelBusy,
    modelsLoaded,
    models,
    sessions,
    sessionAction,
    loading,
    sessionBusy,
    attachmentPolicy,
    composerObjectName,
    setModels,
    setSessions,
    setModelBusy,
    setError,
    submit,
    cancel,
}: WorkspaceComposerProps) {
    return (
        <div className="assistant-composer-region" hidden={conversationView === "trajectory"}>
            <div className="assistant-composer-shell">
                {/* 切换会话时 remount Composer，清空附件队列与输入草稿。 */}
                <ChatComposer
                    compact={compact}
                    contextUsageTransport={transport}
                    contextUsageSessionId={activeSessionId}
                    contextUsageModelId={
                        sessions.find((session) => session.id === activeSessionId)?.modelId
                    }
                    memoryQuote={memoryQuote}
                    memorySlot={transport.memory ? <MemoryToolbar /> : undefined}
                    preferencesSlot={
                        transport.expressionPreferences ? (
                            <ExpressionPreferencesSettings
                                request={(input) => transport.expressionPreferences!(input)}
                            />
                        ) : undefined
                    }
                    key={activeSessionId ?? "new-session"}
                    loading={activeRunId !== undefined}
                    disabled={
                        hasPendingApproval ||
                        archiveBusy ||
                        modelBusy ||
                        (transport.listModels !== undefined &&
                            modelsLoaded &&
                            models.length === 0) ||
                        sessionAction !== undefined
                    }
                    placeholder={
                        hasPendingApproval
                            ? "请先完成当前表单或审批"
                            : modelBusy
                              ? "正在切换模型，请稍候…"
                              : transport.listModels !== undefined &&
                                  modelsLoaded &&
                                  models.length === 0
                                ? "请先配置并启用模型"
                                : sessionAction !== undefined
                                  ? "请先完成当前会话操作"
                                  : "提问或输入 / 使用技能"
                    }
                    modelSlot={
                        transport.listModels ? (
                            <ChatModelSelect
                                models={models}
                                modelsLoaded={modelsLoaded}
                                modelBusy={modelBusy}
                                modelId={
                                    sessions.find((s) => s.id === activeSessionId)?.modelId ??
                                    models.find((m) => m.isDefault)?.id ??
                                    null
                                }
                                disabled={
                                    loading ||
                                    sessionBusy ||
                                    hasPendingApproval ||
                                    modelBusy ||
                                    !activeSessionId
                                }
                                hasPendingApproval={hasPendingApproval}
                                onRefreshModels={() => {
                                    void transport.listModels!()
                                        .then((r) => setModels(r.items))
                                        .catch(() => setError("刷新模型列表失败。"));
                                }}
                                onChange={(modelId) => {
                                    if (!activeSessionId) return;
                                    setModelBusy(true);
                                    setError(undefined);
                                    void transport
                                        .updateSession(activeSessionId, { modelId })
                                        .then((updated) =>
                                            setSessions((items) =>
                                                items.map((s) =>
                                                    s.id === updated.id ? updated : s,
                                                ),
                                            ),
                                        )
                                        .catch(() =>
                                            setError(
                                                "模型切换失败；执行或二次确认期间不能切换，请刷新后重试。",
                                            ),
                                        )
                                        .finally(() => setModelBusy(false));
                                }}
                            />
                        ) : null
                    }
                    objectName={composerObjectName}
                    {...(attachmentPolicy &&
                    activeSessionId &&
                    transport.uploadAttachment &&
                    transport.removeAttachment
                        ? {
                              attachmentPolicy,
                              onUploadAttachment: (file: File, signal: AbortSignal) =>
                                  transport.uploadAttachment!(activeSessionId, file, signal),
                              onRemoveAttachment: (id: string) =>
                                  transport.removeAttachment!(activeSessionId, id),
                          }
                        : {})}
                    onSubmit={(value, files) => submit(value, files)}
                    onCancel={cancel}
                />
            </div>
        </div>
    );
}
