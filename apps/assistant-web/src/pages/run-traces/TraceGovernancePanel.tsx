/** 运行追踪页的导出与过期正文清理（策略来自 traceGovernancePolicy）。 */

import { FloatingNotice } from "@assistant/assistant-ui";

import { OperationFeedback } from "@assistant/assistant-ui";
import { useOperationMessage } from "../../components/useOperationMessage.js";
import { Button, Descriptions, Empty, Modal, Space, Tooltip, Typography } from "antd";
import { useEffect, useRef, useState } from "react";
import { FileSearchOutlined } from "@ant-design/icons";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import type { TraceCleanupPlan, TraceGovernancePolicy } from "@assistant/contracts";

/** 将治理/导出 API 错误转为面板 Alert 文案。 */
const messageFor = (error: unknown) =>
    error instanceof AssistantApiError ? error.message : "操作未完成，请稍后重试。";

export function TraceGovernancePanel({
    transport,
    runId,
    onCleaned,
}: {
    transport: AssistantApiTransport;
    runId?: string | undefined;
    onCleaned?: () => void;
}) {
    const [policy, setPolicy] = useState<TraceGovernancePolicy>();
    const [plan, setPlan] = useState<TraceCleanupPlan>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [setNotice, noticeContext] = useOperationMessage();
    const version = useRef(0);
    useEffect(() => {
        const current = ++version.current;
        // runId 或 transport 变化时重置本地状态并重新拉治理策略。
        setError(undefined);
        setNotice(undefined);
        setPlan(undefined);
        setPolicy(undefined);
        setBusy(false);
        void transport
            .traceGovernancePolicy()
            .then((result) => {
                if (version.current === current) setPolicy(result);
            })
            .catch((reason) => {
                if (version.current === current) setError(messageFor(reason));
            });
        return () => {
            version.current++;
        };
    }, [transport, runId]);

    /** 拉取待清理 span/正文数量，不直接删除数据。 */
    const preview = async () => {
        const current = version.current;
        setBusy(true);
        setError(undefined);
        setNotice(undefined);
        try {
            const result = await transport.previewTraceCleanup();
            if (version.current === current) setPlan(result);
        } catch (reason) {
            if (version.current === current) setError(messageFor(reason));
        } finally {
            if (version.current === current) setBusy(false);
        }
    };

    /** 用户确认 digest 后执行清理，403/404/409 时关闭预览计划。 */
    const confirm = async () => {
        if (!plan) return;
        const current = version.current;
        setBusy(true);
        setError(undefined);
        try {
            const result = await transport.executeTraceCleanup(plan.id, plan.confirmationDigest);
            if (version.current === current) {
                setPlan(undefined);
                setNotice(
                    `已清理 ${result.spanCount} 个步骤的 ${result.payloadCount} 份过期正文，保留调用元数据及审计记录。`,
                );
                onCleaned?.();
            }
        } catch (reason) {
            if (version.current === current) {
                setError(messageFor(reason));
                if (reason instanceof AssistantApiError && [403, 404, 409].includes(reason.status))
                    setPlan(undefined);
            }
        } finally {
            if (version.current === current) setBusy(false);
        }
    };

    /** 将单次 Run 导出为浏览器下载的 JSON（可选含 span 正文）。 */
    const download = async (includeContent: boolean) => {
        if (!runId) return;
        const current = version.current;
        setBusy(true);
        setError(undefined);
        setNotice(undefined);
        try {
            const result = await transport.exportRunTrace(runId, includeContent);
            if (version.current !== current) return;
            const url = URL.createObjectURL(
                new Blob([JSON.stringify(result, null, 2)], {
                    type: "application/json;charset=utf-8",
                }),
            );
            const link = document.createElement("a");
            link.href = url;
            link.download = `run-trace-${result.payload.run.id}.json`;
            document.body.append(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            setNotice(includeContent ? "含正文的 JSON 导出已生成。" : "元数据 JSON 导出已生成。");
        } catch (reason) {
            if (version.current === current) setError(messageFor(reason));
        } finally {
            if (version.current === current) setBusy(false);
        }
    };
    const hasPayloads = Boolean(plan?.payloadCount);

    return (
        <section className="run-traces-governance" aria-label={runId ? "运行导出" : "正文保留治理"}>
            {error && !plan ? <OperationFeedback content={error} /> : null}
            {noticeContext}
            {policy ? (
                <div className={runId ? "run-traces-export-controls" : "run-traces-retention"}>
                    {runId ? (
                        <>
                            <Space wrap size={12}>
                                <Button
                                    disabled={!policy.canExport || busy}
                                    onClick={() => void download(false)}
                                >
                                    导出元数据 JSON
                                </Button>
                                <Button
                                    disabled={!policy.canExport || !policy.canReadContent || busy}
                                    onClick={() => void download(true)}
                                >
                                    导出含正文 JSON
                                </Button>
                            </Space>
                            {!policy.canExport ? (
                                <Typography.Text type="secondary">
                                    仅平台管理员可导出运行记录。
                                </Typography.Text>
                            ) : null}
                        </>
                    ) : (
                        <>
                            <div className="run-traces-retention-copy">
                                <Typography.Text strong>
                                    正文保留 {policy.payloadRetentionDays} 天
                                </Typography.Text>
                                <Typography.Text type="secondary">
                                    已结束运行到期后停止提供正文，运行中与暂停中的记录继续保留。
                                </Typography.Text>
                            </div>
                            <div className="run-traces-retention-actions">
                                <Tooltip
                                    title={
                                        policy.canCleanup
                                            ? "预览待清理记录，确认后才会执行清理。"
                                            : "仅平台管理员可清理过期正文。"
                                    }
                                    trigger={["hover", "focus"]}
                                >
                                    <span tabIndex={!policy.canCleanup ? 0 : undefined}>
                                        <Button
                                            color="primary"
                                            variant="filled"
                                            icon={<FileSearchOutlined />}
                                            disabled={!policy.canCleanup || busy}
                                            loading={busy}
                                            onClick={() => void preview()}
                                        >
                                            预览过期正文清理
                                        </Button>
                                    </span>
                                </Tooltip>
                            </div>
                        </>
                    )}
                </div>
            ) : null}
            <Modal
                title={hasPayloads ? "确认清理过期追踪正文" : "过期追踪正文清理预览"}
                open={!!plan}
                centered
                onCancel={() => {
                    if (!busy) setPlan(undefined);
                }}
                maskClosable={!busy}
                closable={!busy}
                footer={
                    <Space>
                        <Button disabled={busy} onClick={() => setPlan(undefined)}>
                            {hasPayloads ? "取消" : "关闭"}
                        </Button>
                        {hasPayloads && (
                            <Button
                                danger
                                type="primary"
                                loading={busy}
                                onClick={() => void confirm()}
                            >
                                清理这批正文
                            </Button>
                        )}
                    </Space>
                }
            >
                {plan &&
                    (hasPayloads ? (
                        <Space orientation="vertical" size={12} style={{ display: "flex" }}>
                            <FloatingNotice
                                type="warning"
                                showIcon
                                title={`本批将清理 ${plan.payloadCount} 份正文`}
                                description={`涉及 ${plan.spanCount} 个步骤，原正文体积 ${(plan.bytes / 1024).toFixed(1)} KiB。`}
                            />
                            <Typography.Text type="secondary">
                                清理范围包括本租户已结束运行的过期追踪正文，含已软删除会话。
                                会话消息、调用元数据和审计记录将保留。
                            </Typography.Text>
                            <Descriptions
                                bordered
                                size="small"
                                column={1}
                                items={[
                                    {
                                        key: "cutoff",
                                        label: "正文过期截止时间",
                                        children: new Date(plan.cutoff).toLocaleString(),
                                    },
                                    {
                                        key: "expires",
                                        label: "本次确认有效至",
                                        children: new Date(plan.expiresAt).toLocaleString(),
                                    },
                                ]}
                            />
                            {plan.hasMore && (
                                <Typography.Text type="secondary">
                                    还有更多过期正文，本批完成后可再次预览。
                                </Typography.Text>
                            )}
                            {error && <OperationFeedback content={error} />}
                        </Space>
                    ) : (
                        <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="当前没有可清理的过期正文"
                        />
                    ))}
            </Modal>
        </section>
    );
}
