/** 按会话/Run 浏览追踪列表、Span 树与可选正文载荷。 */

import { RefreshButton } from "../../components/RefreshButton.js";
import { ListPagination } from "../../components/ListPagination.js";
import { Link } from "react-router-dom";
import { TraceGovernancePanel } from "./TraceGovernancePanel.js";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import {
    Alert,
    Button,
    Card,
    Descriptions,
    Drawer,
    Empty,
    Input,
    Space,
    Table,
    Tag,
    Tree,
    Typography,
} from "antd";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import type {
    RunTraceDetail,
    RunTraceSummary,
    RunTracePage,
    RunTraceSpan,
    TracePayloadInfo,
} from "@assistant/contracts";
import "./run-traces.css";

/** 列表列展示会话标题，已删除会话附加 Tag 提示。 */
function TraceSessionName({ run }: { run: RunTraceSummary }) {
    return (
        <Space size={6} wrap>
            <Typography.Text ellipsis style={{ maxWidth: 240 }} title={run.sessionTitle}>
                {run.sessionTitle || "未命名会话"}
            </Typography.Text>
            {run.sessionStatus === "deleted" ? <Tag color="default">会话已删除</Tag> : null}
        </Space>
    );
}

const labels: Record<string, string> = {
    queued: "排队中",
    running: "运行中",
    interrupted: "已暂停",
    completed: "已完成",
    failed: "失败",
    cancelled: "已取消",
    unknown: "结果未知",
};
const payloadLabels: Record<TracePayloadInfo["state"], string> = {
    captured: "已采集",
    blocked: "敏感检查阻断",
    oversized: "超过采集上限",
    disabled: "未采集",
    expired: "已过保留期",
};

/** 追踪 API 失败时的统一提示文案。 */
const errorMessage = (error: unknown) =>
    error instanceof AssistantApiError ? error.message : "读取失败，请稍后重试。";

interface TraceNode {
    key: string;
    title: string;
    children: TraceNode[];
}

/** 将扁平 span 列表按 parentId 组装为 Ant Design Tree 数据。 */
function traceTree(spans: RunTraceSpan[]): TraceNode[] {
    const nodes = new Map(
        spans.map((span) => [
            span.id,
            {
                key: span.id,
                title: `${span.kind} · ${span.name} · ${labels[span.status]}`,
                children: [] as TraceNode[],
            },
        ]),
    );
    const roots: TraceNode[] = [];
    for (const span of spans) {
        const node = nodes.get(span.id)!;
        const parent = span.parentId ? nodes.get(span.parentId) : undefined;
        if (parent && parent !== node) parent.children.push(node);
        else roots.push(node);
    }
    return roots;
}

export function RunTracesPage({
    transport,
    isAdmin,
}: {
    transport: AssistantApiTransport;
    isAdmin: boolean;
}) {
    const [params] = useSearchParams();
    const [sessionId, setSessionId] = useState(params.get("sessionId") ?? "");
    const [filter, setFilter] = useState(params.get("sessionId") ?? "");
    const [runSession, setRunSession] = useState<string>();
    const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
    const cursor = cursors.at(-1);
    const [page, setPage] = useState<RunTracePage>({ items: [] });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string>();
    const [selected, setSelected] = useState<string>();
    const [detail, setDetail] = useState<RunTraceDetail>();
    const [selectedSpan, setSelectedSpan] = useState<string>();
    const [detailError, setDetailError] = useState<string>();
    const [detailLoading, setDetailLoading] = useState(false);
    const [body, setBody] = useState<{ title: string; text: string }>();
    const [bodyLoading, setBodyLoading] = useState(false);
    const generation = useRef(0);
    const [refresh, setRefresh] = useState(0);
    useEffect(() => {
        let disposed = false;
        setLoading(true);
        setError(undefined);
        void transport
            .listRunTraces({
                ...(cursor ? { cursor } : {}),
                ...((runSession ?? filter) ? { sessionId: runSession ?? filter } : {}),
                ...(runSession ? {} : { groupBy: "session" as const }),
            })
            .then((result) => {
                if (!disposed) setPage(result);
            })
            .catch((e) => {
                if (!disposed) {
                    setPage({ items: [] });
                    setError(errorMessage(e));
                }
            })
            .finally(() => {
                if (!disposed) setLoading(false);
            });
        return () => {
            disposed = true;
        };
    }, [transport, isAdmin, cursor, filter, runSession, refresh]);
    useEffect(() => {
        generation.current++;
        setBody(undefined);
        setBodyLoading(false);
        setDetail(undefined);
        setDetailError(undefined);
        setSelectedSpan(undefined);
        if (!selected) return;
        let disposed = false;
        setDetailLoading(true);
        void transport
            .getRunTrace(selected)
            .then((result) => {
                if (!disposed) setDetail(result);
            })
            .catch((e) => {
                if (!disposed) setDetailError(errorMessage(e));
            })
            .finally(() => {
                if (!disposed) setDetailLoading(false);
            });
        return () => {
            disposed = true;
        };
    }, [selected, transport, isAdmin, refresh]);
    useEffect(
        () => () => {
            generation.current++;
        },
        [],
    );

    /** 读取正文。 */
    const readBody = async (span: RunTraceSpan, side: "input" | "output") => {
        if (!selected) return;
        const version = ++generation.current;
        setBodyLoading(true);
        setBody(undefined);
        setDetailError(undefined);
        try {
            const result = await transport.getRunTraceContent(selected, span.id, side);
            if (version === generation.current)
                setBody({
                    title: `${span.name} · ${side === "input" ? "输入" : "输出"}`,
                    text: JSON.stringify(result.value, null, 2),
                });
        } catch (e) {
            if (version === generation.current) setDetailError(errorMessage(e));
        } finally {
            if (version === generation.current) setBodyLoading(false);
        }
    };

    /** 加载More。 */
    const loadMore = async () => {
        if (!selected || !detail?.nextCursor) return;
        const id = selected;
        const version = generation.current;
        setDetailLoading(true);
        try {
            const next = await transport.getRunTrace(id, detail.nextCursor);
            if (version === generation.current)
                setDetail((current) =>
                    current ? { ...next, spans: [...current.spans, ...next.spans] } : next,
                );
        } catch (e) {
            if (version === generation.current) setDetailError(errorMessage(e));
        } finally {
            if (version === generation.current) setDetailLoading(false);
        }
    };
    const focusedSpan =
        detail?.spans.find((span) => span.id === selectedSpan) ??
        detail?.spans.find((span) => span.kind === "model") ??
        detail?.spans[0];
    return (
        <PageContainer
            header={{
                title: "会话管理",
                subTitle: isAdmin
                    ? "按会话查看本租户的运行记录与执行详情"
                    : "仅展示你的运行记录、调用步骤与执行状态",
            }}
        >
            <main id="main-content" className="run-traces-page">
                {isAdmin && (
                    <TraceGovernancePanel
                        transport={transport}
                        onCleaned={() => setRefresh((n) => n + 1)}
                    />
                )}
                <ProCard
                    title={
                        <Space wrap className="run-traces-header-toolbar">
                            {runSession && (
                                <Button
                                    onClick={() => {
                                        setCursors([undefined]);
                                        setPage({ items: [] });
                                        setRunSession(undefined);
                                    }}
                                >
                                    返回会话列表
                                </Button>
                            )}
                            <Input.Search
                                disabled={runSession !== undefined}
                                aria-label="按会话 ID 筛选"
                                placeholder="输入会话 ID"
                                value={sessionId}
                                allowClear
                                onChange={(e) => setSessionId(e.target.value)}
                                onSearch={() => {
                                    setCursors([undefined]);
                                    setFilter(sessionId.trim());
                                    setRefresh((n) => n + 1);
                                }}
                            />
                        </Space>
                    }
                >
                    {error ? <Alert type="error" showIcon title={error} /> : null}
                    <Table
                        rowKey={runSession ? "id" : "sessionId"}
                        loading={loading}
                        dataSource={page.items}
                        pagination={false}
                        scroll={{ x: 1200 }}
                        columns={[
                            ...(runSession
                                ? [
                                        {
                                            title: "运行 ID",
                                            dataIndex: "id",
                                            render: (id: string, run: RunTraceSummary) => (
                                                <Button
                                                    type="link"
                                                    disabled={run.sessionStatus === "deleted"}
                                                    title={
                                                        run.sessionStatus === "deleted"
                                                            ? "会话已删除，仅保留运行摘要"
                                                            : "查看运行详情"
                                                    }
                                                    onClick={() => setSelected(id)}
                                                >
                                                    {id}
                                                </Button>
                                            ),
                                        },
                                  ]
                                : []),
                            {
                                title: "会话",
                                key: "session",
                                width: 320,
                                render: (_value: unknown, run: RunTraceSummary) => (
                                    <TraceSessionName run={run} />
                                ),
                            },
                            { title: "用户", dataIndex: "ownerId" },
                            {
                                title: runSession ? "模型版本" : "最近运行模型",
                                dataIndex: "modelConfigVersion",
                            },
                            {
                                title: runSession ? "状态" : "最近运行状态",
                                dataIndex: "status",
                                render: (status: string) => (
                                    <Tag
                                        color={
                                            status === "failed"
                                                ? "error"
                                                : status === "completed"
                                                  ? "success"
                                                  : "default"
                                        }
                                    >
                                        {labels[status]}
                                    </Tag>
                                ),
                            },
                            {
                                title: runSession ? "开始时间" : "最近运行时间",
                                dataIndex: "createdAt",
                                render: (value: string) => new Date(value).toLocaleString(),
                            },
                            ...(runSession
                                ? []
                                : [
                                        {
                                            title: "操作",
                                            key: "runs",
                                            render: (_value: unknown, run: RunTraceSummary) => (
                                                <Button
                                                    type="link"
                                                    onClick={() => {
                                                        setCursors([undefined]);
                                                        setPage({ items: [] });
                                                        setRunSession(run.sessionId);
                                                    }}
                                                >
                                                    查看运行
                                                </Button>
                                            ),
                                        },
                                  ]),
                        ]}
                    />
                    <ListPagination
                        page={cursors.length}
                        hasNext={!!page.nextCursor}
                        loading={loading}
                        onChange={(next) =>
                            setCursors((value) =>
                                next <= value.length
                                    ? value.slice(0, next)
                                    : [...value, page.nextCursor],
                            )
                        }
                    />
                </ProCard>
                <Drawer
                    title="运行详情"
                    classNames={{ body: "run-traces-detail" }}
                    extra={
                        <RefreshButton
                            label="刷新运行状态"
                            onClick={() => setRefresh((n) => n + 1)}
                            loading={detailLoading}
                        />
                    }
                    open={!!selected}
                    onClose={() => {
                        generation.current++;
                        setSelected(undefined);
                        setBody(undefined);
                    }}
                    size="large"
                    destroyOnHidden
                >
                    {selected && isAdmin ? (
                        <Card size="small" title="导出与运维">
                            <Link to={`/trace-operations?runId=${encodeURIComponent(selected)}`}>
                                性能、告警与托管归档
                            </Link>
                            <TraceGovernancePanel transport={transport} runId={selected} />
                        </Card>
                    ) : null}
                    {detailError ? <Alert type="error" showIcon title={detailError} /> : null}
                    {detail ? (
                        <>
                            <Card size="small" title="运行概览">
                                <Descriptions
                                    bordered
                                    column={1}
                                    size="small"
                                    className="run-traces-summary"
                                    items={[
                                        { key: "run", label: "运行", children: detail.run.id },
                                        {
                                            key: "session-name",
                                            label: "会话名称",
                                            children: <TraceSessionName run={detail.run} />,
                                        },
                                        {
                                            key: "session",
                                            label: "会话 ID",
                                            children: detail.run.sessionId,
                                        },
                                        {
                                            key: "status",
                                            label: "状态",
                                            children: (
                                                <Tag
                                                    color={
                                                        detail.run.status === "failed"
                                                            ? "red"
                                                            : detail.run.status === "completed"
                                                              ? "green"
                                                              : "blue"
                                                    }
                                                >
                                                    {labels[detail.run.status]}
                                                </Tag>
                                            ),
                                        },
                                        {
                                            key: "context",
                                            label: "Context 快照",
                                            children: detail.run.contextSnapshotId,
                                        },
                                        {
                                            key: "resume",
                                            label: "原运行",
                                            children: detail.run.resumedFromRunId ?? "—",
                                        },
                                    ]}
                                />
                            </Card>
                            <Alert
                                type="info"
                                showIcon
                                title="正文为脱敏后的历史快照；调用完成不代表业务最终成功。查看正文会记录审计。"
                            />
                            {detail.spans.length === 0 ? (
                                <Empty description="本次运行没有采集到调用步骤" />
                            ) : null}
                            <Tree
                                showLine
                                treeData={traceTree(detail.spans)}
                                selectedKeys={focusedSpan ? [focusedSpan.id] : []}
                                onSelect={(keys) =>
                                    setSelectedSpan(keys[0] ? String(keys[0]) : undefined)
                                }
                                aria-label="执行调用树"
                            />
                            <ol className="run-traces-spans">
                                {(focusedSpan ? [focusedSpan] : []).map((span) => (
                                    <li key={span.id}>
                                        <div className="run-traces-span-heading">
                                            <Typography.Text strong>{span.name}</Typography.Text>
                                            <Tag>{span.kind}</Tag>
                                            <Tag
                                                color={
                                                    span.status === "failed" ? "error" : "default"
                                                }
                                            >
                                                {labels[span.status]}
                                            </Tag>
                                        </div>
                                        <Typography.Text type="secondary">
                                            {new Date(span.startedAt).toLocaleString()}
                                            {span.finishedAt
                                                ? ` · ${Math.max(0, Date.parse(span.finishedAt) - Date.parse(span.startedAt))} ms`
                                                : " · 尚无结束记录"}
                                        </Typography.Text>
                                        <div className="run-traces-identifiers">
                                            调用：{span.id}
                                            <br />
                                            父调用：{span.parentId ?? "根调用"}
                                            {span.toolCallId ? (
                                                <>
                                                    <br />
                                                    工具调用：{span.toolCallId}
                                                </>
                                            ) : null}
                                        </div>
                                        {span.serverId ? (
                                            <Typography.Paragraph type="secondary">
                                                MCP：{span.serverId} / {span.toolName} · 参数阶段：
                                                {span.inputStage === "mcp-invocation"
                                                    ? "实际调用"
                                                    : "工具请求"}
                                                <br />
                                                Schema：{span.schemaDigest}
                                            </Typography.Paragraph>
                                        ) : null}
                                        {span.errorCode ? (
                                            <Typography.Text type="danger">
                                                {span.errorCode}
                                                {span.errorStatus
                                                    ? ` · HTTP ${span.errorStatus}`
                                                    : ""}
                                            </Typography.Text>
                                        ) : null}
                                        <Space wrap>
                                            {(["input", "output"] as const).map((side) => {
                                                const payload = span[side];
                                                return (
                                                    <Button
                                                        key={side}
                                                        size="small"
                                                        loading={bodyLoading}
                                                        disabled={
                                                            !detail.canReadContent ||
                                                            payload?.state !== "captured"
                                                        }
                                                        onClick={() => void readBody(span, side)}
                                                    >
                                                        {side === "input" ? "输入" : "输出"} ·{" "}
                                                        {payload
                                                            ? payloadLabels[payload.state]
                                                            : "无记录"}
                                                    </Button>
                                                );
                                            })}
                                        </Space>
                                    </li>
                                ))}
                            </ol>
                            {detail.nextCursor ? (
                                <Button loading={detailLoading} onClick={() => void loadMore()}>
                                    加载更多步骤
                                </Button>
                            ) : null}
                            {!detail.canReadContent ? (
                                <Typography.Paragraph type="secondary">
                                    仅平台管理员可查看审计正文。
                                </Typography.Paragraph>
                            ) : null}
                        </>
                    ) : null}
                </Drawer>
                <Drawer
                    title={body?.title ?? "调用正文"}
                    open={!!body}
                    onClose={() => setBody(undefined)}
                    size="large"
                    destroyOnHidden
                >
                    <pre className="run-traces-body">{body?.text}</pre>
                </Drawer>
            </main>
        </PageContainer>
    );
}
