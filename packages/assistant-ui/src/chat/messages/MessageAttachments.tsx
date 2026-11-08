/** 用户消息附件列表与下载入口。 */
import { CsvDraftReview } from "./CsvDraftReview.js";
import { OperationFeedback } from "../../components/OperationFeedback.js";
import type { ChatAgentPort } from "@assistant/assistant-transport";
import type { AgUiEvent, AttachmentSection, AttachmentSummary } from "@assistant/contracts";
import { FileCard } from "@ant-design/x";
import { Button, Empty, Flex, Modal, Spin } from "antd";
import { useState } from "react";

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
    const [downloading, setDownloading] = useState(false);
    return (
        <>
            <Flex gap={8} wrap="wrap" className="assistant-message-attachments">
                {files.map((file) => (
                    <div
                        className="assistant-message-file-card"
                        key={file.id}
                        role="button"
                        tabIndex={!transport.attachmentText || busy ? -1 : 0}
                        aria-label={`查看附件：${file.name}`}
                        aria-disabled={!transport.attachmentText || busy}
                        onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                event.currentTarget.click();
                            }
                        }}
                        onClick={() => {
                            if (!transport.attachmentText || busy) return;
                            setSelected(file);
                            setSections([]);
                            setError("");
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
                            提取文本{sections.length > 0 ? ` · ${sections.length} 个片段` : ""}
                            {selected ? ` · ${(selected.size / 1024).toFixed(1)} KB` : ""}
                        </span>
                    </div>
                }
                className="assistant-attachment-preview"
                width={760}
                centered
                open={selected !== undefined}
                onCancel={() => setSelected(undefined)}
                footer={
                    <Button
                        type="primary"
                        loading={downloading}
                        disabled={
                            !selected || !transport.downloadAttachment || busy || Boolean(error)
                        }
                        onClick={() => {
                            if (!selected || !transport.downloadAttachment) return;
                            const file = selected;
                            setDownloading(true);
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
                                .catch(() => setError("附件下载失败，请重试。"))
                                .finally(() => setDownloading(false));
                        }}
                    >
                        下载原文件
                    </Button>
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
                {selected?.name.toLowerCase().endsWith(".csv") && runId && transport.csvDraft && (
                    <CsvDraftReview
                        key={selected.id}
                        runId={runId}
                        request={(input) => transport.csvDraft!(sessionId, selected.id, input)}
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
                            <Empty description="暂无可预览文本，请下载原文件查看" />
                        )}
                        {sections.map((section, index) => (
                            <section key={index}>
                                <strong>{section.location}</strong>
                                <pre>{section.text}</pre>
                            </section>
                        ))}
                    </div>
                )}
            </Modal>
        </>
    );
}
