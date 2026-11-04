/** ChatComposer模块，负责 chat/composer 下的实现。 */

import {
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
import { Alert, Badge, Button, Dropdown, Flex, Upload, type MenuProps } from "antd";
import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";

import type { AttachmentPolicy, AttachmentDto, AttachmentSummary } from "@assistant/contracts";

const SenderSwitch = Sender.Switch;
type ComposerAttachment = NonNullable<AttachmentsProps<AttachmentDto>["items"]>[number];

// These are editable writing prompts, not MCP tools or grants of permission.
const quickCommands = [
    { value: "/summarize", label: "总结内容", prompt: "请总结以下内容，提炼要点：\n" },
    { value: "/explain", label: "解释说明", prompt: "请解释以下内容，并给出易懂的示例：\n" },
    { value: "/compare", label: "对比分析", prompt: "请对比以下内容，说明差异和适用条件：\n" },
    {
        value: "/sources",
        label: "核对依据",
        prompt: "请核对以下结论的依据，区分已验证事实、推断和未知信息：\n",
    },
];

type AnalysisModeKey = "quality" | "trend" | "anomaly";

interface AnalysisMode {
    readonly icon: ReactNode;
    readonly label: string;
    readonly skill: NonNullable<SenderProps["skill"]>;
    readonly slotConfig: NonNullable<SenderProps["slotConfig"]>;
}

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

/** 渲染ChatComposer组件。 */
export function ChatComposer({
    loading,
    disabled,
    placeholder,
    topSlot,
    modelSlot,
    attachmentPolicy,
    onUploadAttachment,
    onRemoveAttachment,
    onSubmit,
    onCancel,
}: {
    loading: boolean;
    disabled?: boolean;
    objectName: string;
    placeholder?: string;
    topSlot?: ReactNode;
    modelSlot?: ReactNode;
    attachmentPolicy?: AttachmentPolicy;
    onUploadAttachment?: (file: File, signal: AbortSignal) => Promise<AttachmentDto>;
    onRemoveAttachment?: (id: string) => Promise<void>;
    onSubmit: (value: string, attachments?: AttachmentSummary[]) => void | Promise<boolean | void>;
    onCancel: () => void;
}) {
    const [value, setValue] = useState("");
    const [trustedEvidence, setTrustedEvidence] = useState(true);
    const [activeModeKey, setActiveModeKey] = useState<AnalysisModeKey | null>(null);
    const senderRef = useRef<ComponentRef<typeof Sender>>(null);
    const attachmentsRef = useRef<ComponentRef<typeof Attachments>>(null);
    const uploads = useRef(new Map<string, AbortController>());
    const reservedFiles = useRef(new Set<string>());
    const uploadQueue = useRef<Promise<void>>(Promise.resolve());

    /** 提供upload文件。 */
    const uploadFile = (file: File, signal: AbortSignal) => {
        const result = uploadQueue.current.then(() => {
            if (signal.aborted || !onUploadAttachment) throw new Error("上传已取消。");
            return onUploadAttachment(file, signal);
        });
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
    const commandQuery = /^\/([^\s/]*)$/.exec(value)?.[1]?.toLowerCase();
    const commandItems = useMemo(
        () =>
            quickCommands
                .filter(
                    (command) =>
                        commandQuery !== undefined &&
                        `${command.value} ${command.label}`.toLowerCase().includes(commandQuery),
                )
                .map(({ value: command, label }) => ({ value: command, label, extra: command })),
        [commandQuery],
    );
    const canSuggest = !disabled && !loading && !activeModeKey && commandItems.length > 0;

    const activeMode = activeModeKey === null ? undefined : analysisModes[activeModeKey];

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
            {topSlot}
            <Suggestion
                block
                items={commandItems}
                open={suggestionOpen && canSuggest}
                onOpenChange={setSuggestionOpen}
                onSelect={(commandValue) => {
                    if (!canSuggest) return;
                    const command = quickCommands.find((item) => item.value === commandValue);
                    if (!command) return;
                    setValue(command.prompt);
                    setSuggestionOpen(false);
                    senderRef.current?.focus({ cursor: "end" });
                }}
            >
                {({ onKeyDown, open }) => (
                    <Sender
                        ref={senderRef}
                        value={value}
                        loading={loading}
                        disabled={Boolean(disabled || submitting)}
                        allowSpeech={!loading && !disabled}
                        header={
                            <Sender.Header
                                className="assistant-attachments-overlay"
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
                                {attachmentError && (
                                    <Alert type="warning" showIcon title={attachmentError} />
                                )}
                                {attachments.some((file) => file.status === "error") && (
                                    <Button
                                        size="small"
                                        type="text"
                                        disabled={Boolean(disabled || loading || submitting)}
                                        onClick={() => {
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
                                        reservedFiles.current.add(file.uid);
                                        setAttachmentError("");
                                        return true;
                                    }}
                                    customRequest={({ file, onSuccess, onError }) => {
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
                            Array.from(files).forEach((file) =>
                                attachmentsRef.current?.upload(file),
                            );
                        }}
                        suffix={false}
                        autoSize={{ minRows: 2, maxRows: 6 }}
                        {...(skill ? { skill } : {})}
                        {...(activeMode ? { slotConfig: activeMode.slotConfig } : {})}
                        placeholder={
                            disabled
                                ? (placeholder ?? "当前暂不可发送")
                                : activeMode
                                  ? ""
                                  : (placeholder ?? "提问或输入 / 使用技能")
                        }
                        onChange={(nextValue) => {
                            setValue(nextValue);
                            setSuggestionOpen(/^\/[^\s/]*$/.test(nextValue));
                        }}
                        onKeyDown={(event) => {
                            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                            onKeyDown(event);
                            // Sender uses a false return value to suppress its own Enter submission.
                            if (open && event.key === "Enter") return false;
                        }}
                        onCancel={onCancel}
                        onSubmit={(message) => {
                            if (disabled || loading || open || submitting) return;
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
                                    <SenderSwitch
                                        className="assistant-composer-optional-control"
                                        value={trustedEvidence}
                                        title={`可信依据模式：${trustedEvidence ? "已开启" : "已关闭"}`}
                                        aria-label="可信依据模式"
                                        icon={<SafetyCertificateOutlined />}
                                        onChange={setTrustedEvidence}
                                    >
                                        可信模式
                                    </SenderSwitch>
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
            <p>回答可能包含模型生成内容；已验证事实会附带可追溯证据。</p>
        </div>
    );
}
