/** 用户消息附件列表与下载入口。 */
import { CsvDraftReview } from "./CsvDraftReview.js";
import { OperationFeedback } from "../../components/OperationFeedback.js";
import type { ChatAgentPort } from "@assistant/assistant-transport";
import type { AgUiEvent, AttachmentSection, AttachmentSummary } from "@assistant/contracts";
import { FileCard } from "@ant-design/x";
import { Button, Empty, Flex, Modal, Spin, Tabs } from "antd";
import { useEffect, useState } from "react";

/** 从鉴权下载接口读取原始字节，按白名单选择浏览器可安全展示的格式。 */
function OriginalAttachment({
    file,
    sessionId,
    transport,
}: {
    file: AttachmentSummary;
    sessionId: string;
    transport: ChatAgentPort<AgUiEvent>;
}) {
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const text = ["txt", "md", "csv"].includes(extension);
    const imageMime =
        extension === "png"
            ? "image/png"
            : ["jpg", "jpeg"].includes(extension)
              ? "image/jpeg"
              : undefined;
    const supported = Boolean(transport.downloadAttachment && (text || imageMime));
    const [preview, setPreview] = useState<string>();
    const [error, setError] = useState(false);

    useEffect(() => {
        if (!supported || !transport.downloadAttachment) return;
        let disposed = false;
        let objectUrl: string | undefined;

        void transport
            .downloadAttachment(sessionId, file.id)
            .then(async (blob) => {
                if (text) {
                    const content = await blob.text();
                    if (!disposed) setPreview(content);
                } else if (!disposed) {
                    // 原件只作为图片资源加载，禁止用 iframe 当网页执行。
                    objectUrl = URL.createObjectURL(blob.slice(0, blob.size, imageMime));
                    setPreview(objectUrl);
                }
            })
            .catch(() => {
                if (!disposed) setError(true);
            });
        return () => {
            disposed = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [file.id, imageMime, sessionId, supported, text, transport]);

    if (!supported) return <Empty description="请下载原文件查看完整内容" />;
    if (error) return <OperationFeedback content="原文件预览失败，请重新打开预览或下载查看。" />;
    if (preview === undefined)
        return (
            <Spin tip="正在读取原文件">
                <div className="assistant-attachment-preview-loading" />
            </Spin>
        );
    return (
        <div className="assistant-attachment-sections">
            {text ? (
                <pre>{preview}</pre>
            ) : (
                <img
                    src={preview}
                    alt={file.name}
                    style={{ maxWidth: "100%" }}
                    onError={() => setError(true)}
                />
            )}
        </div>
    );
}

export function MessageAttachments({
    files,
    sessionId,
    runId,
    transport,
}: {
    files: readonly AttachmentSummary[];
    sessionId: string;
    runId?: string | undefined;
    transport: ChatAgentPort<AgUiEvent>;
}) {
    const [selected, setSelected] = useState<AttachmentSummary>();
    const [sections, setSections] = useState<AttachmentSection[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [downloadError, setDownloadError] = useState("");
    const [tab, setTab] = useState("text");
    const [downloading, setDownloading] = useState(false);
    return (
        <>
            <Flex gap={8} wrap="wrap" className="assistant-message-attachments">
                {files.map((file) => (
                    <div
                        className="assistant-message-file-card"
                        key={file.id}
                        role="button"
                        tabIndex={
                            (!transport.attachmentText && !transport.downloadAttachment) || busy
                                ? -1
                                : 0
                        }
                        aria-label={`查看附件：${file.name}`}
                        aria-disabled={
                            (!transport.attachmentText && !transport.downloadAttachment) || busy
                        }
                        onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                event.currentTarget.click();
                            }
                        }}
                        onClick={() => {
                            if (
                                (!transport.attachmentText && !transport.downloadAttachment) ||
                                busy
                            )
                                return;
                            setSelected(file);
                            setTab(transport.attachmentText ? "text" : "original");
                            setDownloadError("");
                            setSections([]);
                            setError("");
                            if (!transport.attachmentText) return;
                            setBusy(true);
                            void transport
                                .attachmentText(sessionId, file.id)
                                .then((result) => setSections(result.sections))
                                .catch(() => setError("附件不可用、已过期或无权访问。"))
                                .finally(() => setBusy(false));
                        }}
                    >
                        <FileCard
                            name={file.name}
                            byte={file.size}
                            type="file"
                            styles={{ root: { width: "100%" }, file: { width: "100%" } }}
                        />
                    </div>
                ))}
            </Flex>
            <Modal
                title={
                    <div className="assistant-attachment-preview-heading">
                        <span className="assistant-attachment-preview-eyebrow">附件预览</span>
                        <span className="assistant-attachment-preview-name">
                            {selected?.name ?? "附件资料"}
                        </span>
                        <span className="assistant-attachment-preview-meta">
                            {selected ? `${(selected.size / 1024).toFixed(1)} KB` : ""}
                        </span>
                    </div>
                }
                className="assistant-attachment-preview"
                width={760}
                centered
                open={selected !== undefined}
                onCancel={() => setSelected(undefined)}
                footer={
                    tab === "original" ? (
                        <Button
                            type="primary"
                            loading={downloading}
                            disabled={!selected || !transport.downloadAttachment}
                            onClick={() => {
                                if (!selected || !transport.downloadAttachment) return;
                                const file = selected;
                                setDownloading(true);
                                setDownloadError("");
                                void transport
                                    .downloadAttachment(sessionId, file.id)
                                    .then((blob) => {
                                        const url = URL.createObjectURL(blob);
                                        const link = document.createElement("a");
                                        link.href = url;
                                        link.download = file.name;
                                        document.body.append(link);
                                        link.click();
                                        link.remove();
                                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                                    })
                                    .catch(() => setDownloadError("附件下载失败，请重试。"))
                                    .finally(() => setDownloading(false));
                            }}
                        >
                            下载原文件
                        </Button>
                    ) : null
                }
            >
                <div className="assistant-attachment-preview-notice" role="note">
                    <span>用户上传资料 · 未经业务系统核验</span>
                    {sections.some((section) => section.method === "ocr") && (
                        <span className="assistant-attachment-preview-ocr-note">
                            OCR 识别可能有错漏，请以原文件为准；识别置信度不代表内容真实。
                        </span>
                    )}
                </div>
                {tab === "original" && downloadError && (
                    <OperationFeedback content={downloadError} />
                )}
                <Tabs
                    activeKey={tab}
                    onChange={setTab}
                    items={[
                        {
                            key: "text",
                            label: "提取文本",
                            disabled: !transport.attachmentText,
                            children: (
                                <>
                                    {selected?.name.toLowerCase().endsWith(".csv") &&
                                        runId &&
                                        transport.csvDraft && (
                                            <CsvDraftReview
                                                key={selected.id}
                                                runId={runId}
                                                request={(input) =>
                                                    transport.csvDraft!(
                                                        sessionId,
                                                        selected.id,
                                                        input,
                                                    )
                                                }
                                            />
                                        )}
                                    {error && <OperationFeedback content={error} />}
                                    {busy ? (
                                        <div className="assistant-attachment-preview-loading">
                                            <Spin tip="正在读取附件">
                                                <div />
                                            </Spin>
                                        </div>
                                    ) : (
                                        <div className="assistant-attachment-sections">
                                            {sections.length === 0 && !error && (
                                                <Empty description="暂无可预览文本" />
                                            )}
                                            {sections.map((section, index) => (
                                                <section key={index}>
                                                    <strong>{section.location}</strong>
                                                    <pre>{section.text}</pre>
                                                </section>
                                            ))}
                                        </div>
                                    )}
                                </>
                            ),
                        },
                        {
                            key: "original",
                            label: "原文件",
                            disabled: !transport.downloadAttachment,
                            children: tab === "original" && selected && (
                                <OriginalAttachment
                                    key={selected.id}
                                    file={selected}
                                    sessionId={sessionId}
                                    transport={transport}
                                />
                            ),
                        },
                    ]}
                />
            </Modal>
        </>
    );
}
