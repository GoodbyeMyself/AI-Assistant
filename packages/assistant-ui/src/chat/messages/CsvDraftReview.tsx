/** 在附件预览中审阅 CSV 原值、保存修改和发起预检。 */
import { Button, Flex, Input, Popconfirm } from "antd";
import { useState } from "react";
import type { CsvDraftRequest, CsvDraftView } from "@assistant/assistant-transport";
import { OperationFeedback } from "../../components/OperationFeedback.js";

type Edits = Record<string, { value: string; reason: string }>;

/** 审阅一份附件草稿，保存后的版本用于预检。 */
export function CsvDraftReview({
    runId,
    request,
}: {
    runId: string;
    request: (input: CsvDraftRequest) => Promise<CsvDraftView>;
}) {
    const [serverId, setServerId] = useState("");
    const [toolName, setToolName] = useState("");
    const [draft, setDraft] = useState<CsvDraftView>();
    const [edits, setEdits] = useState<Edits>({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const dirty = Object.keys(edits).length > 0;

    /** 请求期间锁定编辑，防止响应覆盖尚未保存的输入。 */
    async function execute(input: CsvDraftRequest) {
        setBusy(true);
        setError("");
        try {
            setDraft(await request(input));
            setEdits({});
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "草稿操作失败。");
        } finally {
            setBusy(false);
        }
    }

    return (
        <Flex vertical gap={8}>
            <strong>CSV 草稿审阅</strong>
            {error && <OperationFeedback content={error} />}
            {!draft ? (
                <Flex gap={8} wrap="wrap">
                    <Input
                        aria-label="MCP 服务 ID"
                        placeholder="MCP 服务 ID"
                        value={serverId}
                        disabled={busy}
                        onChange={(event) => setServerId(event.target.value)}
                    />
                    <Input
                        aria-label="写入工具名称"
                        placeholder="写入工具名称"
                        value={toolName}
                        disabled={busy}
                        onChange={(event) => setToolName(event.target.value)}
                    />
                    <Button
                        loading={busy}
                        disabled={!serverId.trim() || !toolName.trim()}
                        onClick={() =>
                            void execute({
                                runId,
                                serverId: serverId.trim(),
                                toolName: toolName.trim(),
                            })
                        }
                    >
                        打开草稿
                    </Button>
                </Flex>
            ) : (
                <>
                    {draft.fields.map((field) => {
                        const edit = Object.hasOwn(edits, field.key) ? edits[field.key] : undefined;
                        return (
                            <Flex key={field.key} vertical gap={4}>
                                <strong>{field.key}</strong>
                                <span>
                                    {field.source
                                        ? `第 ${field.source.startLine}–${field.source.endLine} 行 · ${field.source.raw}`
                                        : "源文件缺少此列"}
                                </span>
                                <Input
                                    aria-label={field.key}
                                    disabled={busy || Boolean(draft?.submission)}
                                    value={edit?.value ?? field.value}
                                    onChange={(event) => {
                                        const value = event.target.value;
                                        setEdits({
                                            ...edits,
                                            [field.key]: { value, reason: edit?.reason ?? "" },
                                        });
                                    }}
                                />
                                {edit && (
                                    <Input
                                        aria-label={`${field.key} 修改依据`}
                                        placeholder="修改依据"
                                        disabled={busy || Boolean(draft?.submission)}
                                        value={edit.reason}
                                        onChange={(event) =>
                                            setEdits({
                                                ...edits,
                                                [field.key]: {
                                                    ...edit,
                                                    reason: event.target.value,
                                                },
                                            })
                                        }
                                    />
                                )}
                            </Flex>
                        );
                    })}
                    <Flex gap={8}>
                        <Button
                            disabled={
                                busy ||
                                !dirty ||
                                Object.values(edits).some(({ reason }) => !reason.trim())
                            }
                            onClick={() => void execute({ runId, version: draft.version, edits })}
                        >
                            保存修改
                        </Button>
                        <Button
                            type="primary"
                            disabled={busy || dirty || Boolean(draft.submission)}
                            onClick={() => {
                                setDraft({ version: draft.version, fields: draft.fields });
                                void execute({
                                    runId,
                                    serverId: serverId.trim(),
                                    toolName: toolName.trim(),
                                    version: draft.version,
                                });
                            }}
                        >
                            业务预检
                        </Button>
                        {draft.preflight && !dirty && !draft.submission && (
                            <Popconfirm
                                title="确认提交业务写入"
                                description={
                                    <pre>{JSON.stringify(draft.preflight.arguments, null, 2)}</pre>
                                }
                                okText="确认提交"
                                cancelText="取消"
                                onConfirm={() => {
                                    const confirmationId = draft.preflight?.confirmationId;
                                    if (!confirmationId) return;
                                    void execute({
                                        runId,
                                        serverId: serverId.trim(),
                                        toolName: toolName.trim(),
                                        version: draft.version,
                                        confirmationId,
                                    });
                                }}
                            >
                                <Button disabled={busy}>提交草稿</Button>
                            </Popconfirm>
                        )}
                        {draft.submission === "succeeded" && <span>业务写入成功</span>}
                        {draft.submission === "unknown" && (
                            <span>写入结果待核对，请到业务系统查看。</span>
                        )}
                    </Flex>
                </>
            )}
        </Flex>
    );
}
