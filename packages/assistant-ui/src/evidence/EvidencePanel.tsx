/** 证据面板模块，负责 src/evidence 下的实现。 */

import {
    AssistantApiError,
    type ChatAgentPort,
    type EvidenceDto,
} from "@assistant/assistant-transport";
import type { AgUiEvent } from "@assistant/contracts";
import {
    Alert,
    Button,
    Card,
    Collapse,
    Descriptions,
    Drawer,
    Skeleton,
    Space,
    Typography,
} from "antd";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { ASSISTANT_OVERLAY_Z_INDEX } from "../theme/theme.js";
import { SafeContent } from "../view/SafeContent.js";

const EVIDENCE_DRAWER_BODY_CLASS = "assistant-evidence-drawer-active";

/** 渲染证据面板组件。 */
export function EvidencePanel({
    referenceIds,
    transport,
    compactOverlay = false,
    answer,
    streaming = false,
    children,
}: {
    referenceIds: readonly string[];
    transport: ChatAgentPort<AgUiEvent>;
    /** 嵌入浮层：更高遮罩、略增高底部抽屉，避免与宿主顶栏桥接按钮抢右上角 */
    compactOverlay?: boolean;
    answer?: string;
    streaming?: boolean;
    children?: ReactNode;
}) {
    const [selected, setSelected] = useState<string>();
    const [evidence, setEvidence] = useState<EvidenceDto>();
    const [error, setError] = useState<string>();
    const request = useRef(0);
    const drawerOpen = selected !== undefined;

    useEffect(() => {
        document.body.classList.toggle(EVIDENCE_DRAWER_BODY_CLASS, drawerOpen);
        return () => {
            document.body.classList.remove(EVIDENCE_DRAWER_BODY_CLASS);
        };
    }, [drawerOpen]);

    /** 打开当前状态。 */
    const open = (referenceId: string) => {
        if (!referenceIds.includes(referenceId)) return;
        const sequence = ++request.current;
        setSelected(referenceId);
        setEvidence(undefined);
        setError(undefined);
        void transport
            .resolveEvidence(referenceId)
            .then((value) => {
                if (sequence === request.current) setEvidence(value);
            })
            .catch((cause: unknown) => {
                if (sequence === request.current)
                    setError(
                        cause instanceof AssistantApiError && cause.code === "EVIDENCE_CHANGED"
                            ? "来源数据已变化，请重新查询后核对最新结果。"
                            : "来源不可用或当前身份无权访问，请重新查询。物理删除、权限变更或服务不可用均可能导致核验失败。",
                    );
            });
    };

    const drawerPlacement = compactOverlay ? "bottom" : "right";
    const drawerSize = compactOverlay ? "88%" : "min(720px, 100vw)";

    return (
        <>
            <Space orientation="vertical" size={12} style={{ width: "100%" }}>
                {answer && (
                    <SafeContent
                        content={answer}
                        streaming={streaming}
                        referenceIds={referenceIds}
                        onOpenEvidence={open}
                    />
                )}
                {children}
                {referenceIds.length > 0 && !streaming && (
                    <Card
                        className="assistant-evidence-card"
                        size="small"
                        title={`数据来源 · ${referenceIds.length} 条查询依据`}
                    >
                        <Space orientation="vertical" style={{ width: "100%" }}>
                            <Typography.Text type="secondary">
                                来源由服务端查询记录生成；模型分析请结合数据核对。
                            </Typography.Text>
                            {referenceIds.map((referenceId, index) => (
                                <Button key={referenceId} block onClick={() => open(referenceId)}>
                                    来源 {index + 1} · 查看查询依据
                                </Button>
                            ))}
                        </Space>
                    </Card>
                )}
            </Space>
            <Drawer
                title="数据来源核验"
                closable={{ placement: "end" }}
                open={drawerOpen}
                placement={drawerPlacement}
                size={drawerSize}
                rootClassName={`assistant-evidence-drawer assistant-evidence-drawer--${drawerPlacement}`}
                classNames={{ mask: "assistant-evidence-drawer-mask" }}
                zIndex={ASSISTANT_OVERLAY_Z_INDEX}
                mask
                maskClosable
                destroyOnHidden
                getContainer={() => document.body}
                rootStyle={{ zIndex: ASSISTANT_OVERLAY_Z_INDEX }}
                styles={{
                    mask: {
                        background: "rgba(0, 0, 0, 0.55)",
                    },
                    header: {
                        padding: "8px 16px",
                        minHeight: 44,
                        position: "relative",
                        zIndex: 2,
                    },
                }}
                onClose={() => {
                    request.current++;
                    setSelected(undefined);
                }}
            >
                {error && <Alert type="error" showIcon title={error} />}
                {!error && !evidence && <Skeleton active />}
                {evidence && (
                    <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
                        {evidence.verification === "matched" && (
                            <Alert
                                className="assistant-evidence-verification"
                                type="success"
                                showIcon
                                title={
                                    <span className="assistant-evidence-verification-line">
                                        <span className="assistant-evidence-verification-label">
                                            身份核验通过
                                        </span>
                                        <span
                                            className="assistant-evidence-verification-note"
                                            title="已按当前身份重新查询业务来源，返回数据与本次回答的查询记录一致。"
                                        >
                                            来源数据与本次查询一致
                                        </span>
                                    </span>
                                }
                            />
                        )}
                        <Descriptions
                            className="assistant-evidence-details"
                            column={1}
                            size="small"
                            bordered
                        >
                            <Descriptions.Item label="引用 ID">
                                {evidence.referenceId}
                            </Descriptions.Item>
                            <Descriptions.Item label="来源类型">
                                {evidence.execution ? "MCP 业务查询" : evidence.source.type}
                            </Descriptions.Item>
                            <Descriptions.Item label="业务对象">
                                {evidence.source.title ??
                                    evidence.source.name ??
                                    evidence.source.id ??
                                    "—"}
                            </Descriptions.Item>
                            {(evidence.dataScope ?? evidence.scope) && (
                                <Descriptions.Item label="查询范围">
                                    <pre
                                        style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                                    >
                                        {JSON.stringify(
                                            evidence.dataScope ?? evidence.scope,
                                            null,
                                            2,
                                        )}
                                    </pre>
                                </Descriptions.Item>
                            )}
                            <Descriptions.Item label="方法">
                                {evidence.methodology ?? "—"}
                            </Descriptions.Item>
                            <Descriptions.Item label="查询时间">
                                {evidence.collectedAt ?? evidence.retrievedAt ?? "—"}
                            </Descriptions.Item>
                            {evidence.execution && (
                                <>
                                    <Descriptions.Item label="业务服务">
                                        {evidence.execution.serverId}
                                    </Descriptions.Item>
                                    <Descriptions.Item label="查询工具">
                                        {evidence.execution.toolName}
                                    </Descriptions.Item>
                                    <Descriptions.Item label="结果摘要 SHA-256">
                                        <Typography.Text style={{ overflowWrap: "anywhere" }}>
                                            {evidence.execution.resultDigest}
                                        </Typography.Text>
                                    </Descriptions.Item>
                                </>
                            )}
                            {evidence.verifiedAt && (
                                <Descriptions.Item label="核验时间">
                                    {evidence.verifiedAt}
                                </Descriptions.Item>
                            )}
                        </Descriptions>
                        {evidence.result && (
                            <Collapse
                                items={[
                                    {
                                        key: "result",
                                        label: "查看接口返回数据",
                                        children: (
                                            <pre
                                                style={{
                                                    maxHeight: 400,
                                                    overflow: "auto",
                                                    whiteSpace: "pre-wrap",
                                                    overflowWrap: "anywhere",
                                                }}
                                            >
                                                {JSON.stringify(evidence.result, null, 2)}
                                            </pre>
                                        ),
                                    },
                                ]}
                            />
                        )}
                    </Space>
                )}
            </Drawer>
        </>
    );
}
