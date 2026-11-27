/**
 * Ant Design X Sender 输入区：快捷 `/` 指令、分析模板 skill 槽、附件上传与 Run 提交。
 * 提交结果由父组件 `onSubmit` 决定；`accepted === false` 时保留草稿与附件。
 */

import { OperationFeedback } from "../../components/OperationFeedback.js";
import {
    ClearOutlined,
    CompressOutlined,
    CloudUploadOutlined,
    LineChartOutlined,
    PaperClipOutlined,
    SafetyCertificateOutlined,
    WarningOutlined,
} from "@ant-design/icons";
import {
    Attachments,
    Sender,
    Suggestion,
    type AttachmentsProps,
    type SenderProps,
} from "@ant-design/x";
import { Badge, Button, Dropdown, Flex, Upload, type MenuProps } from "antd";
import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";

import type { ChatAgentPort } from "@assistant/assistant-transport";
import type {
    AgUiEvent,
    AttachmentPolicy,
    AttachmentDto,
    AttachmentSummary,
} from "@assistant/contracts";

const SenderSwitch = Sender.Switch;
type ComposerAttachment = NonNullable<AttachmentsProps<AttachmentDto>["items"]>[number];

// 上下文命令选中后填入输入框，提交时由服务端执行。
const quickCommands = [
    { value: "/clear", label: "清空上下文" },
    { value: "/compact", label: "压缩上下文" },
];

type AnalysisModeKey = "quality" | "trend" | "anomaly";

interface AnalysisMode {
    readonly icon: ReactNode;
    readonly label: string;
    readonly skill: NonNullable<SenderProps["skill"]>;
    readonly slotConfig: NonNullable<SenderProps["slotConfig"]>;
}

/** 预置分析模板：通过 Sender skill + slotConfig 填充结构化提问，非服务端技能注册。 */
const analysisModes: Record<AnalysisModeKey, AnalysisMode> = {
    quality: {
        icon: <SafetyCertificateOutlined />,
        label: "质量分析",
        skill: {
            value: "quality",
            title: "数据质量分析",
            closable: true,
        },
        slotConfig: [
            { type: "text", value: "请分析" },
            {
                type: "select",
                key: "dimension",
                props: {
                    options: ["完整性", "准确性", "一致性"],
                    placeholder: "选择质量维度",
                },
            },
            { type: "text", value: "情况，并附可信依据。" },
        ],
    },
    trend: {
        icon: <LineChartOutlined />,
        label: "趋势分析",
        skill: {
            value: "trend",
            title: "趋势分析",
            closable: true,
        },
        slotConfig: [
            { type: "text", value: "请分析最近" },
            {
                type: "select",
                key: "window",
                props: {
                    options: ["7 天", "30 天", "90 天"],
                    placeholder: "选择时间范围",
                },
            },
            { type: "text", value: "的数据变化趋势。" },
        ],
    },
    anomaly: {
        icon: <WarningOutlined />,
        label: "异常检测",
        skill: {
            value: "anomaly",
            title: "异常检测",
            closable: true,
        },
        slotConfig: [
            { type: "text", value: "请检查是否存在" },
            {
                type: "select",
                key: "signal",
                props: {
                    options: ["突增", "突降", "缺失", "延迟"],
                    placeholder: "选择异常类型",
                },
            },
            { type: "text", value: "等风险信号。" },
        ],
    },
};

const iconButtonStyle = { fontSize: 16 };

/** 底部 Composer：校验附件与策略后调用 `onSubmit`，Run 进行中由 `loading` 展示取消。 */
export function ChatComposer({
    compact = false,
    contextUsageTransport,
    contextUsageSessionId,
    contextUsageModelId,
    loading,
    disabled,
    placeholder,
    topSlot,
    modelSlot,
    preferencesSlot,
    attachmentPolicy,
    onUploadAttachment,
    onRemoveAttachment,
    onSubmit,
    onCancel,
}: {
    compact?: boolean;
    contextUsageTransport?: ChatAgentPort<AgUiEvent>;
    contextUsageSessionId?: string | undefined;
    contextUsageModelId?: string | undefined;
    loading: boolean;
    disabled?: boolean;
    objectName: string;
    placeholder?: string;
    topSlot?: ReactNode;
    modelSlot?: ReactNode;
    preferencesSlot?: ReactNode;
    attachmentPolicy?: AttachmentPolicy;
    onUploadAttachment?: (file: File, signal: AbortSignal) => Promise<AttachmentDto>;
    onRemoveAttachment?: (id: string) => Promise<void>;
    onSubmit: (value: string, attachments?: AttachmentSummary[]) => void | Promise<boolean | void>;
    onCancel: () => void;
}) {
    const [value, setValue] = useState("");
    const [activeModeKey, setActiveModeKey] = useState<AnalysisModeKey | null>(null);
    const senderRef = useRef<ComponentRef<typeof Sender>>(null);
    const attachmentsRef = useRef<ComponentRef<typeof Attachments>>(null);
    const uploads = useRef(new Map<string, AbortController>());
    const reservedFiles = useRef(new Set<string>());
    const uploadQueue = useRef<Promise<void>>(Promise.resolve());

    /** 串行上传队列，避免并发上传突破会话附件策略。 */
    const uploadFile = (file: File, signal: AbortSignal) => {
        const result = uploadQueue.current.then(() => {
            if (signal.aborted || !onUploadAttachment) throw new Error("上传已取消。");
            return onUploadAttachment(file, signal);
        });
        // 队列链路上吞掉 rejection，保证后续文件仍能继续 uploadFile。
        uploadQueue.current = result.then(
            () => undefined,
            () => undefined,
        );
        return result;
    };

    const mounted = useRef(true);
    const [submitting, setSubmitting] = useState(false);
    const [attachmentsOpen, setAttachmentsOpen] = useState(false);
    const [attachments, setAttachments] = useState<
        NonNullable<AttachmentsProps<AttachmentDto>["items"]>
    >([]);
    const [attachmentError, setAttachmentError] = useState("");

    // 卸载时 abort 进行中的上传，避免 setState on unmounted。
    useEffect(() => {
        mounted.current = true;
        const controllers = uploads.current;
        return () => {
            mounted.current = false;
            controllers.forEach((controller) => controller.abort());
            controllers.clear();
        };
    }, []);
    const [suggestionOpen, setSuggestionOpen] = useState(false);

    // 输入为 `/` 或 `/xxx` 时匹配 quickCommands，与活动分析模板互斥。
    const commandQuery = /^\/([^\s/]*)$/.exec(value)?.[1]?.toLowerCase();
    const [contextPercent, setContextPercent] = useState<number>();
    const lookupUsage =
        !disabled &&
        !loading &&
        !activeModeKey &&
        commandQuery !== undefined &&
        "compact".includes(commandQuery);
    useEffect(() => {
        setContextPercent(undefined);
        if (!lookupUsage || !contextUsageSessionId || !contextUsageTransport?.contextUsage) return;
        let current = true;
        void contextUsageTransport
            .contextUsage(contextUsageSessionId)
            .then(({ estimatedTokens, autoCompactTokenLimit }) => {
                if (current && autoCompactTokenLimit > 0)
                    setContextPercent(Math.round((estimatedTokens / autoCompactTokenLimit) * 100));
            })
            .catch(() => undefined);
        return () => {
            current = false;
        };
    }, [lookupUsage, contextUsageSessionId, contextUsageModelId, contextUsageTransport]);

    const commandItems = useMemo(
        () =>
            quickCommands
                .filter(
                    (command) =>
                        commandQuery !== undefined &&
                        `${command.value} ${command.label}`.toLowerCase().includes(commandQuery),
                )
                .map(({ value: command, label }) => {
                    const isCompact = command === "/compact";
                    const hasUsage = isCompact && contextPercent !== undefined;
                    const usage = hasUsage ? Math.min(100, Math.max(0, contextPercent)) : 0;
                    const description = isCompact
                        ? `压缩此会话的上下文${hasUsage ? `（已使用 ${contextPercent}%）` : ""}`
                        : "清空模型上下文，保留聊天记录";
                    return {
                        value: command,
                        label: (
                            <span className="assistant-command-label">
                                <span className="assistant-command-name">{label}</span>
                                <span className="assistant-command-description">{description}</span>
                            </span>
                        ),
                        icon: hasUsage ? (
                            <span
                                aria-hidden="true"
                                className="assistant-command-usage"
                                style={{
                                    backgroundImage: `conic-gradient(var(--assistant-command-accent) ${usage}%, var(--assistant-command-track) 0)`,
                                }}
                            />
                        ) : isCompact ? (
                            <CompressOutlined aria-hidden />
                        ) : (
                            <ClearOutlined aria-hidden />
                        ),
                        extra: <span className="assistant-command-shortcut">{command}</span>,
                    };
                }),
        [commandQuery, contextPercent],
    );
    const canSuggest = !disabled && !loading && !activeModeKey && commandItems.length > 0;

    const activeMode = activeModeKey === null ? undefined : analysisModes[activeModeKey];

    // 活动模板时展示 skill 标签；关闭 skill 即退出 slotConfig 结构化输入。
    const skill = useMemo(() => {
        if (!activeMode) return undefined;
        return {
            ...activeMode.skill,
            closable: {
                onClose: () => setActiveModeKey(null),
            },
        } satisfies NonNullable<SenderProps["skill"]>;
    }, [activeMode]);

    const modeMenuItems: MenuProps["items"] = useMemo(
        () =>
            (Object.keys(analysisModes) as AnalysisModeKey[]).map((key) => ({
                key,
                icon: analysisModes[key].icon,
                label: analysisModes[key].label,
            })),
        [],
    );

    return (
        <div className="assistant-composer">
            <OperationFeedback type="warning" content={attachmentError} />
            {topSlot}
            <Suggestion
                block
                classNames={{ popup: "assistant-command-popup" }}
                items={commandItems}
                open={suggestionOpen && canSuggest}
                onOpenChange={setSuggestionOpen}
                onSelect={(commandValue) => {
                    if (!canSuggest) return;
                    const command = quickCommands.find((item) => item.value === commandValue);
                    if (!command) return;

                    setValue(command.value);
                    setSuggestionOpen(false);
                    senderRef.current?.focus({ cursor: "end" });
                }}
            >
                {({ onKeyDown, open }) => (
                    <Sender
                        ref={senderRef}
                        value={value}
                        loading={loading}
                        // submitting 覆盖父级 disabled 未涵盖的「发送中」窗口，防止连点。
                        disabled={Boolean(disabled || submitting)}
                        allowSpeech={!loading && !disabled}
                        header={
                            <Sender.Header
                                className={
                                    attachmentsOpen
                                        ? "assistant-attachments-overlay is-open"
                                        : "assistant-attachments-overlay"
                                }
                                title={`附件${attachments.length ? `（${attachments.length}/${attachmentPolicy?.maxFiles ?? 0}）` : ""}`}
                                open={attachmentsOpen}
                                onOpenChange={setAttachmentsOpen}
                                styles={{
                                    content: {
                                        maxHeight: "min(260px, 35dvh)",
                                        overflowY: "auto",
                                    },
                                }}
                            >
                                {attachments.some((file) => file.status === "error") && (
                                    <Button
                                        size="small"
                                        type="text"
                                        disabled={Boolean(disabled || loading || submitting)}
                                        onClick={() => {
                                            // 失败项先标记 uploading，再串行走 uploadFile 重试。
                                            const failed = attachments.filter(
                                                (file) => file.status === "error",
                                            );
                                            setAttachmentError("");
                                            setAttachments((current) =>
                                                current.map((file) =>
                                                    file.status === "error"
                                                        ? {
                                                              ...file,
                                                              status: "uploading",
                                                              description: "上传并解析中…",
                                                          }
                                                        : file,
                                                ),
                                            );
                                            failed.forEach((file) => {
                                                if (!file.originFileObj) return;
                                                const controller = new AbortController();
                                                uploads.current.set(file.uid, controller);
                                                void (async () => {
                                                    try {
                                                        // 重试前先删服务端已登记附件，避免同一文件重复占用配额。
                                                        if (file.response?.id)
                                                            await onRemoveAttachment?.(
                                                                file.response.id,
                                                            );
                                                        const result = await uploadFile(
                                                            file.originFileObj!,
                                                            controller.signal,
                                                        );
                                                        if (
                                                            !mounted.current ||
                                                            controller.signal.aborted
                                                        )
                                                            return;
                                                        setAttachments((current) =>
                                                            current.map((item) =>
                                                                item.uid === file.uid
                                                                    ? {
                                                                          ...item,
                                                                          response: result,
                                                                          status:
                                                                              result.status ===
                                                                              "ready"
                                                                                  ? "done"
                                                                                  : "error",
                                                                          description:
                                                                              result.status ===
                                                                              "ready"
                                                                                  ? "已就绪"
                                                                                  : "处理失败，请重试或移除",
                                                                      }
                                                                    : item,
                                                            ),
                                                        );
                                                        if (result.error)
                                                            setAttachmentError(result.error);
                                                    } catch (error) {
                                                        if (
                                                            !mounted.current ||
                                                            controller.signal.aborted
                                                        )
                                                            return;
                                                        setAttachmentError(
                                                            error instanceof Error
                                                                ? error.message
                                                                : "附件重试失败。",
                                                        );
                                                        setAttachments((current) =>
                                                            current.map((item) =>
                                                                item.uid === file.uid
                                                                    ? {
                                                                          ...item,
                                                                          status: "error",
                                                                          description:
                                                                              "处理失败，请重试或移除",
                                                                      }
                                                                    : item,
                                                            ),
                                                        );
                                                    } finally {
                                                        uploads.current.delete(file.uid);
                                                    }
                                                })();
                                            });
                                        }}
                                    >
                                        重试失败附件
                                    </Button>
                                )}
                                <Attachments
                                    ref={attachmentsRef}
                                    items={attachments}
                                    multiple
                                    disabled={Boolean(disabled || loading || submitting)}
                                    {...(attachmentPolicy
                                        ? {
                                              accept: attachmentPolicy.allowedExtensions
                                                  .map((extension) => `.${extension}`)
                                                  .join(","),
                                          }
                                        : {})}
                                    beforeUpload={(file) => {
                                        setAttachmentsOpen(true);

                                        // 扩展名、单文件大小、数量均在客户端预检；超限返回 LIST_IGNORE。
                                        if (
                                            disabled ||
                                            loading ||
                                            submitting ||
                                            !attachmentPolicy ||
                                            !onUploadAttachment
                                        )
                                            return Upload.LIST_IGNORE;
                                        if (
                                            !attachmentPolicy.allowedExtensions.some((extension) =>
                                                file.name.toLowerCase().endsWith(`.${extension}`),
                                            )
                                        ) {
                                            setAttachmentError(
                                                `暂不支持此类型，请选择 ${attachmentPolicy.allowedExtensions.join("、").toUpperCase()}。`,
                                            );
                                            return Upload.LIST_IGNORE;
                                        }
                                        if (
                                            file.size >
                                            (attachmentPolicy?.maxFileSizeMB ?? 0) * 1024 * 1024
                                        ) {
                                            setAttachmentError(
                                                `单个文件不能超过 ${attachmentPolicy?.maxFileSizeMB ?? 0} MB。`,
                                            );
                                            return Upload.LIST_IGNORE;
                                        }
                                        if (
                                            !reservedFiles.current.has(file.uid) &&
                                            reservedFiles.current.size >=
                                                (attachmentPolicy?.maxFiles ?? 0)
                                        ) {
                                            setAttachmentError(
                                                `最多添加 ${attachmentPolicy?.maxFiles ?? 0} 个附件。`,
                                            );
                                            return Upload.LIST_IGNORE;
                                        }

                                        // 通过预检后占位 uid，与 onRemove 释放、提交后 clear 配对。
                                        reservedFiles.current.add(file.uid);
                                        setAttachmentError("");
                                        return true;
                                    }}
                                    customRequest={({ file, onSuccess, onError }) => {
                                        // Ant Upload 走 customRequest；AbortController 登记在 uploads 供 onRemove 取消。
                                        if (
                                            typeof file === "string" ||
                                            !(file instanceof File) ||
                                            !onUploadAttachment
                                        )
                                            return;
                                        const controller = new AbortController();
                                        const uid = "uid" in file ? String(file.uid) : file.name;
                                        uploads.current.set(uid, controller);
                                        void uploadFile(file, controller.signal)
                                            .then((result) => {
                                                if (!mounted.current || controller.signal.aborted)
                                                    return;
                                                if (result.status !== "ready") {
                                                    const message =
                                                        result.error ?? "附件处理失败。";
                                                    setAttachmentError(message);
                                                    onError?.(new Error(message), result);
                                                } else onSuccess?.(result);
                                            })
                                            .catch((error: unknown) => {
                                                if (mounted.current && !controller.signal.aborted) {
                                                    const message =
                                                        error instanceof Error
                                                            ? error.message
                                                            : "附件上传失败，请重试。";
                                                    setAttachmentError(message);
                                                    onError?.(new Error(message));
                                                }
                                            })
                                            .finally(() => uploads.current.delete(uid));
                                        return { abort: () => controller.abort() };
                                    }}
                                    onRemove={async (file: ComposerAttachment) => {
                                        // Run 进行中或本地 submitting 时不允许改附件列表。
                                        if (submitting || loading) return false;
                                        try {
                                            uploads.current.get(file.uid)?.abort();
                                            if (file.response?.id)
                                                await onRemoveAttachment?.(file.response.id);
                                            reservedFiles.current.delete(file.uid);
                                            return true;
                                        } catch {
                                            setAttachmentError("移除失败，请稍后重试。");
                                            return false;
                                        }
                                    }}
                                    onChange={({
                                        fileList,
                                    }: {
                                        fileList: ComposerAttachment[];
                                    }) => {
                                        // fileList 可能超过 maxFiles，截断以与 beforeUpload 计数一致。
                                        const nextFiles = fileList.slice(
                                            0,
                                            attachmentPolicy?.maxFiles ?? 0,
                                        );
                                        setAttachments(
                                            nextFiles.map((file) => ({
                                                ...file,
                                                description:
                                                    file.status === "uploading"
                                                        ? "上传并解析中…"
                                                        : file.status === "error"
                                                          ? "处理失败，请重试或移除"
                                                          : file.status === "done"
                                                            ? "已就绪"
                                                            : "等待上传",
                                            })),
                                        );
                                        if (nextFiles.length === 0) setAttachmentError("");
                                    }}
                                    placeholder={(type) => ({
                                        icon: <CloudUploadOutlined />,
                                        title:
                                            type === "drop"
                                                ? "将文件拖到这里"
                                                : "点击或拖拽添加附件",
                                        description: attachmentPolicy
                                            ? `支持 ${attachmentPolicy.allowedExtensions.join("、").toUpperCase()}；最多 ${attachmentPolicy.maxFiles} 个，每个 ${attachmentPolicy.maxFileSizeMB} MB`
                                            : "附件服务不可用",
                                    })}
                                    getDropContainer={() => senderRef.current?.nativeElement}
                                />
                            </Sender.Header>
                        }
                        onPasteFile={(files) => {
                            if (disabled || loading) return;
                            setAttachmentsOpen(true);

                            // 粘贴文件走 Attachments.upload，与拖拽共用 beforeUpload/customRequest。
                            Array.from(files).forEach((file) =>
                                attachmentsRef.current?.upload(file),
                            );
                        }}
                        suffix={false}
                        autoSize={{ minRows: compact ? 1 : 2, maxRows: 6 }}
                        {...(skill ? { skill } : {})}
                        {...(activeMode ? { slotConfig: activeMode.slotConfig } : {})}
                        placeholder={
                            disabled
                                ? (placeholder ?? "当前暂不可发送")
                                : activeMode
                                  ? // 结构化 slot 由 Sender 渲染，占位符留空避免与模板文案重叠。
                                    ""
                                  : (placeholder ?? "提问或输入 / 使用技能")
                        }
                        onChange={(nextValue) => {
                            setValue(nextValue);

                            // 仅当整行仍是 `/` 或 `/前缀` 时展开 Suggestion，避免普通问题误触发。
                            setSuggestionOpen(/^\/[^\s/]*$/.test(nextValue));
                        }}
                        onKeyDown={(event) => {
                            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                            onKeyDown(event);

                            // 快捷指令面板打开时 Enter 选中指令，返回 false 阻止 Sender 默认发送。
                            if (open && event.key === "Enter") return false;
                        }}
                        onCancel={onCancel}
                        onSubmit={(message) => {
                            // Suggestion 打开时 Enter 用于选指令；submitting 防重入。
                            if (disabled || loading || open || submitting) return;

                            // 仅 status=ready 的 AttachmentDto 可随 Run 提交；总大小再对照 policy。
                            if (
                                attachments.some(
                                    (file) =>
                                        file.status !== "done" ||
                                        !file.response ||
                                        file.response.status !== "ready",
                                )
                            ) {
                                setAttachmentsOpen(true);
                                setAttachmentError("请等待附件就绪，或移除处理失败的附件。");
                                return;
                            }
                            const trimmed = message.trim();
                            if (!trimmed) return;
                            const selected = attachments.map((file) => file.response!);
                            if (
                                attachmentPolicy &&
                                selected.reduce((size, file) => size + file.size, 0) >
                                    attachmentPolicy.maxTotalSizeMB * 1024 * 1024
                            ) {
                                setAttachmentError("附件总大小超过限制，请减少附件。");
                                return;
                            }
                            setSubmitting(true);
                            void Promise.resolve(onSubmit(trimmed, selected))
                                .then((accepted) => {
                                    // 父组件返回 false 表示未创建 Run，不清空输入与附件。
                                    if (accepted === false || !mounted.current) return;
                                    setValue("");
                                    reservedFiles.current.clear();
                                    setAttachments([]);
                                    setAttachmentsOpen(false);
                                    setAttachmentError("");
                                    setSuggestionOpen(false);
                                })
                                .catch(() => {
                                    if (mounted.current)
                                        setAttachmentError("发送失败，草稿已保留，请重试。");
                                })
                                .finally(() => {
                                    if (mounted.current) setSubmitting(false);
                                });
                        }}
                        footer={(actionNode) => (
                            <Flex
                                justify="space-between"
                                align="center"
                                className="assistant-composer-footer"
                            >
                                <Flex gap="small" align="center" wrap="wrap">
                                    <Badge dot={attachments.length > 0 && !attachmentsOpen}>
                                        <Button
                                            type="text"
                                            className={
                                                attachments.length > 0
                                                    ? "assistant-attachment-button--selected"
                                                    : ""
                                            }
                                            style={iconButtonStyle}
                                            icon={<PaperClipOutlined />}
                                            aria-label="添加附件"
                                            title={attachmentPolicy ? "添加附件" : "附件服务不可用"}
                                            aria-expanded={attachmentsOpen}
                                            disabled={Boolean(
                                                disabled ||
                                                loading ||
                                                submitting ||
                                                !attachmentPolicy,
                                            )}
                                            onClick={() =>
                                                setAttachmentsOpen((current) => !current)
                                            }
                                        />
                                    </Badge>
                                    {preferencesSlot}
                                    {/* 选中模板后 Sender 使用 slotConfig；与 `/` 快捷指令互斥（canSuggest）。 */}
                                    <Dropdown
                                        menu={{
                                            selectedKeys: activeModeKey ? [activeModeKey] : [],
                                            items: modeMenuItems,
                                            onClick: (item) =>
                                                setActiveModeKey(item.key as AnalysisModeKey),
                                        }}
                                        disabled={disabled ?? false}
                                    >
                                        <SenderSwitch
                                            className="assistant-composer-optional-control"
                                            value={Boolean(activeMode)}
                                            icon={<LineChartOutlined />}
                                        >
                                            分析模板
                                        </SenderSwitch>
                                    </Dropdown>
                                </Flex>
                                <Flex align="center" gap={8} className="assistant-composer-actions">
                                    {modelSlot}
                                    {actionNode}
                                </Flex>
                            </Flex>
                        )}
                    />
                )}
            </Suggestion>
            {/* 合规提示：与 Evidence 引用能力互补，不构成授权说明。 */}
            <p>回答可能包含模型生成内容；已验证事实会附带可追溯证据。</p>
        </div>
    );
}
