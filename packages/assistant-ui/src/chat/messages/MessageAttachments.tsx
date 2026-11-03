import type { ChatAgentPort } from "@assistant/assistant-transport";
import type { AgUiEvent, AttachmentSection, AttachmentSummary } from "@assistant/contracts";
import { FileCard } from "@ant-design/x";
import { Alert, Button, Flex, Modal, Spin } from "antd";
import { useState } from "react";

export function MessageAttachments({
  files,
  sessionId,
  transport,
}: {
  files: readonly AttachmentSummary[];
  sessionId: string;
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
        title={selected?.name ?? "附件资料"}
        open={selected !== undefined}
        onCancel={() => setSelected(undefined)}
        footer={
          <Button
            loading={downloading}
            disabled={!selected || !transport.downloadAttachment || busy || Boolean(error)}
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
        <Alert type="info" showIcon title="用户上传资料，内容未经业务系统核验。" />
        {sections.some((section) => section.method === "ocr") && (
          <Alert
            type="warning"
            showIcon
            title="包含 OCR 识别内容，可能存在错字或遗漏，请核对原文件；识别置信度不代表内容真实。"
          />
        )}
        {error && <Alert type="error" title={error} />}
        {busy ? (
          <Spin />
        ) : (
          <div className="assistant-attachment-sections">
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
