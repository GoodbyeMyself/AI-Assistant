/** 运维管理：指标、告警、加密归档与密钥轮换。 */

import { CheckOutlined, DeleteOutlined, DownloadOutlined, LockOutlined } from "@ant-design/icons";
import { RowActionButton } from "../../components/RowActionButton.js";
import { CreateButton } from "../../components/CreateButton.js";
import { FloatingNotice } from "@assistant/assistant-ui";

import { OperationFeedback } from "@assistant/assistant-ui";
import { useOperationMessage } from "../../components/useOperationMessage.js";
import { QueryTableToolbar } from "../../components/QueryTableToolbar.js";
import { SearchInput } from "../../components/SearchInput.js";
import { RefreshButton } from "../../components/RefreshButton.js";
import { ListPagination } from "../../components/ListPagination.js";
import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { TABLE_PAGINATION } from "../../config/pagination.js";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import {
    BellOutlined,
    InboxOutlined,
    InfoCircleOutlined,
    LineChartOutlined,
} from "@ant-design/icons";
import {
    Tooltip,
    Button,
    Checkbox,
    Modal,
    Popconfirm,
    Select,
    Space,
    Tabs,
    Tag,
    Typography,
} from "antd";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import type {
    TraceOperationsPolicy,
    TraceMetrics,
    TraceAlert,
    TraceArchive,
    TraceKeyInventory,
    TraceRotationPlan,
} from "@assistant/contracts";
import "./run-traces.css";

/** 运维 API 错误的统一提示。 */
const errorText = (e: unknown) =>
    e instanceof AssistantApiError ? e.message : "请求未完成，请稍后重试。";

/** 延迟指标 null 时展示占位符。 */
const ms = (value: number | null) => (value === null ? "—" : `${value.toFixed(1)} ms`);
const alertNames: Record<string, string> = {
    MODEL_FAILURE_RATE: "模型失败率",
    TOOL_FAILURE_RATE: "工具失败率",
    MODEL_SLOW: "模型慢调用",
    TOOL_SLOW: "工具慢调用",
    TRACE_PERSISTENCE_FAILURE: "追踪或审计写入异常",
};
const stateNames: Record<string, string> = {
    open: "待处理",
    acknowledged: "已确认",
    resolved: "已恢复",
    building: "归档中",
    ready: "已归档",
    failed: "归档失败",
    purging: "移除中",
    purged: "已移除",
};

function tabWithHelp(label: string, Icon: typeof InfoCircleOutlined, help: string) {
    return (
        <Space size={4}>
            {label}
            <Tooltip title={help} trigger={["hover", "focus"]}>
                <span tabIndex={0} aria-label={`${label}说明`}>
                    <Icon aria-hidden />
                </span>
            </Tooltip>
        </Space>
    );
}

export function TraceOperationsPage({
    transport,
    isAdmin,
}: {
    transport: AssistantApiTransport;
    isAdmin: boolean;
}) {
    const [params] = useSearchParams();
    const [tab, setTab] = useState("metrics"),
        [version, setVersion] = useState(0),
        [policy, setPolicy] = useState<TraceOperationsPolicy>();
    const [metrics, setMetrics] = useState<TraceMetrics>(),
        [alerts, setAlerts] = useState<TraceAlert[]>([]),
        [archives, setArchives] = useState<TraceArchive[]>([]),
        [inventory, setInventory] = useState<TraceKeyInventory>();
    const [archiveCursors, setArchiveCursors] = useState<(string | undefined)[]>([undefined]),
        [nextCursor, setNextCursor] = useState<string>();
    const [archiveTotal, setArchiveTotal] = useState<number>();
    const archiveCursor = archiveCursors.at(-1);
    const [setNotice, noticeContext] = useOperationMessage("info");
    const [error, setError] = useState<string>(),
        [loading, setLoading] = useState(false),
        [busy, setBusy] = useState(false);
    const [runId, setRunId] = useState(params.get("runId") ?? ""),
        [includeContent, setIncludeContent] = useState(false),
        [rotation, setRotation] = useState<TraceRotationPlan>();
    const [hours, setHours] = useState(24);
    const requestId = useRef<string | undefined>(undefined),
        generation = useRef(0);
    useEffect(() => {
        if (!isAdmin) return;
        let active = true;
        void transport
            .traceOperationsPolicy()
            .then((result) => {
                if (active) setPolicy(result);
            })
            .catch((e) => {
                if (active) setError(errorText(e));
            });
        return () => {
            active = false;
        };
    }, [transport, isAdmin, version]);
    useEffect(() => {
        if (!isAdmin) return;
        let active = true;
        setLoading(true);
        setError(undefined);

        /** 按当前 Tab 拉取指标/告警/归档/密钥清单；归档与密钥受 policy 能力开关约束。 */
        const load = async () => {
            if (tab === "metrics") {
                const now = Date.now();
                const to = new Date(now).toISOString(),
                    from = new Date(now - hours * 3600000).toISOString();
                const result = await transport.traceMetrics(from, to);
                if (active) setMetrics(result);
            } else if (tab === "alerts") {
                const result = await transport.traceAlerts();
                if (active) {
                    setAlerts(result.items);
                    if (result.truncated) setNotice("仅展示最近 100 条告警。");
                }
            } else if (tab === "archives" && policy?.canArchive) {
                const result = await transport.traceArchives(archiveCursor);
                if (active) {
                    setArchives(result.items);
                    setNextCursor(result.nextCursor);
                    setArchiveTotal(result.total);
                }
            } else if (tab === "keys" && policy?.canRotateKeys) {
                const result = await transport.traceKeyInventory();
                if (active) setInventory(result);
            }
        };
        void load()
            .catch((e) => {
                if (active) setError(errorText(e));
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [
        transport,
        isAdmin,
        tab,
        version,
        archiveCursor,
        hours,
        policy?.canArchive,
        policy?.canRotateKeys,
    ]);
    useEffect(() => {
        if (tab !== "alerts" || !isAdmin) return;
        const timer = window.setInterval(() => setVersion((v) => v + 1), 30000);
        return () => window.clearInterval(timer);
    }, [tab, isAdmin]);
    useEffect(
        () => () => {
            generation.current++;
        },
        [transport, isAdmin],
    );

    /** 包装 mutating 操作：成功后 bump version 触发数据 Tab 重载。 */
    const action = async (work: () => Promise<void>) => {
        const current = generation.current;
        setBusy(true);
        setError(undefined);
        setNotice(undefined);
        try {
            await work();
            if (current === generation.current) setVersion((v) => v + 1);
        } catch (e) {
            if (current === generation.current) setError(errorText(e));
        } finally {
            if (current === generation.current) setBusy(false);
        }
    };

    /** 为指定 runId 创建加密归档，幂等键防重复提交。 */
    const create = () =>
        action(async () => {
            requestId.current ??= crypto.randomUUID();
            const row = await transport.createTraceArchive(
                runId.trim(),
                includeContent,
                requestId.current,
            );
            requestId.current = undefined;
            setNotice(`归档已保存：${row.id}`);
            setArchiveCursors([undefined]);
        });

    const checkArchiveRun = async (value: string) => {
        const id = value.trim();
        if (!id || busy) return;
        const current = generation.current;
        setBusy(true);
        setError(undefined);
        setNotice(undefined);
        try {
            const { run } = await transport.getRunTrace(id);
            if (current !== generation.current) return;
            setNotice(
                ["completed", "failed", "cancelled"].includes(run.status)
                    ? "已找到结束的 Run，可创建加密归档。"
                    : "已找到 Run，请等运行结束后再归档。",
            );
        } catch (error) {
            if (current === generation.current) setError(errorText(error));
        } finally {
            if (current === generation.current) setBusy(false);
        }
    };

    /** 下载已就绪归档 JSON 到本地文件。 */
    const download = (id: string) =>
        action(async () => {
            const current = generation.current;
            const documentValue = await transport.downloadTraceArchive(id);
            if (current !== generation.current) return;
            const url = URL.createObjectURL(
                new Blob([JSON.stringify(documentValue, null, 2)], {
                    type: "application/json;charset=utf-8",
                }),
            );
            const link = document.createElement("a");
            link.href = url;
            link.download = `trace-archive-${id}.json`;
            document.body.append(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        });
    if (!isAdmin) return <FloatingNotice type="warning" showIcon title="需要平台管理员权限。" />;
    const refreshAction = (
        <RefreshButton
            label="刷新运维数据"
            loading={loading}
            disabled={busy}
            onClick={() => setVersion((v) => v + 1)}
        />
    );
    return (
        <PageContainer
            header={{ title: "运维管理", subTitle: "性能、平台内告警、加密归档与密钥版本管理" }}
        >
            <main id="main-content" className="run-traces-page">
                {error ? <OperationFeedback content={error} /> : null}
                {noticeContext}
                <ProCard
                    className="trace-operations-card"
                    title={
                        <Space wrap className="run-traces-header-toolbar">
                            <Tag color={policy?.evaluation.healthy ? "success" : "warning"}>
                                {policy?.evaluation.healthy
                                    ? "告警评估器可用"
                                    : "告警评估尚未完成或不可用"}
                            </Tag>
                            <Typography.Text type="secondary">
                                最近评估：
                                {policy?.evaluation.lastCheckedAt
                                    ? new Date(policy.evaluation.lastCheckedAt).toLocaleString()
                                    : "—"}
                            </Typography.Text>
                        </Space>
                    }
                >
                    <Tabs
                        activeKey={tab}
                        onChange={(key) => {
                            setTab(key);
                            setNotice(undefined);
                        }}
                        items={[
                            {
                                key: "metrics",
                                label: tabWithHelp(
                                    "性能聚合",
                                    LineChartOutlined,
                                    "统计模型与工具调用，不重复计算编排节点。耗时来自已结束步骤；未知和中断不计作成功，Token 仅显示供应商已报告部分。",
                                ),
                                children: (
                                    <>
                                        {metrics?.truncated ? (
                                            <FloatingNotice
                                                type="warning"
                                                showIcon
                                                title="分组超过上限，仅展示调用量最高的 100 组，不代表全局总计。"
                                            />
                                        ) : null}
                                        <QueryTableToolbar
                                            filters={
                                                <>
                                                    <label htmlFor="trace-metrics-hours">
                                                        时间范围
                                                    </label>
                                                    <Select<number>
                                                        id="trace-metrics-hours"
                                                        value={hours}
                                                        onChange={setHours}
                                                        options={[
                                                            { label: "最近一天", value: 24 },
                                                            { label: "最近一周", value: 7 * 24 },
                                                            { label: "最近一个月", value: 30 * 24 },
                                                        ]}
                                                        style={{ width: 144 }}
                                                    />
                                                </>
                                            }
                                            actions={refreshAction}
                                        />
                                        <Table
                                            rowKey="key"
                                            dataSource={metrics?.groups ?? []}
                                            pagination={TABLE_PAGINATION}
                                            scroll={{ x: 1100 }}
                                            columns={[
                                                { title: "模型版本 / 工具", dataIndex: "name" },
                                                { title: "类型", dataIndex: "kind" },
                                                { title: "调用数", dataIndex: "calls" },
                                                { title: "失败", dataIndex: "failed" },
                                                { title: "未知", dataIndex: "unknown" },
                                                { title: "中断", dataIndex: "interrupted" },
                                                { title: "平均", dataIndex: "meanMs", render: ms },
                                                { title: "P50", dataIndex: "p50Ms", render: ms },
                                                { title: "P95", dataIndex: "p95Ms", render: ms },
                                                { title: "最大", dataIndex: "maxMs", render: ms },
                                                {
                                                    title: "已知 Token",
                                                    render: (_, row) =>
                                                        `${row.totalTokens}（${row.tokenReportedCalls}/${row.calls} 次报告）`,
                                                },
                                            ]}
                                        />
                                    </>
                                ),
                            },
                            {
                                key: "alerts",
                                label: tabWithHelp(
                                    "告警中心",
                                    BellOutlined,
                                    "自动检查最近 5 分钟的失败率和慢调用，同一问题去重。确认不等于恢复，条件消失后由评估器标记恢复。此处不发送外部消息。",
                                ),
                                children: (
                                    <>
                                        <QueryTableToolbar
                                            actions={
                                                <>
                                                    <Button
                                                        disabled={!policy?.canManageAlerts || busy}
                                                        onClick={() =>
                                                            void action(async () => {
                                                                const result =
                                                                    await transport.evaluateTraceAlerts();
                                                                if (!result.healthy)
                                                                    throw new Error(
                                                                        "Evaluation failed",
                                                                    );
                                                            })
                                                        }
                                                    >
                                                        立即评估
                                                    </Button>
                                                    {refreshAction}
                                                </>
                                            }
                                        />
                                        <Table
                                            rowKey="id"
                                            dataSource={alerts}
                                            pagination={TABLE_PAGINATION}
                                            columns={[
                                                {
                                                    title: "问题",
                                                    dataIndex: "code",
                                                    render: (code: string) =>
                                                        alertNames[code] ?? code,
                                                },
                                                { title: "对象", dataIndex: "group" },
                                                {
                                                    title: "级别",
                                                    dataIndex: "severity",
                                                    render: (v: string) => (
                                                        <Tag
                                                            color={
                                                                v === "critical"
                                                                    ? "error"
                                                                    : "warning"
                                                            }
                                                        >
                                                            {v === "critical" ? "严重" : "警告"}
                                                        </Tag>
                                                    ),
                                                },
                                                {
                                                    title: "状态",
                                                    dataIndex: "state",
                                                    render: (v: string) => stateNames[v],
                                                },
                                                {
                                                    title: "最近出现",
                                                    dataIndex: "lastSeenAt",
                                                    render: (v: string) =>
                                                        new Date(v).toLocaleString(),
                                                },
                                                {
                                                    title: "操作",
                                                    render: (_, row) => (
                                                        <RowActionButton
                                                            label="确认已知晓"
                                                            icon={<CheckOutlined />}
                                                            disabled={
                                                                !policy?.canManageAlerts ||
                                                                row.state !== "open" ||
                                                                busy
                                                            }
                                                            onClick={() =>
                                                                void action(async () => {
                                                                    await transport.acknowledgeTraceAlert(
                                                                        row.id,
                                                                    );
                                                                })
                                                            }
                                                        />
                                                    ),
                                                },
                                            ]}
                                        />
                                    </>
                                ),
                            },
                            {
                                key: "archives",
                                label: tabWithHelp(
                                    "托管归档",
                                    InboxOutlined,
                                    `归档以密文保存于私有持久卷，保留 ${policy?.archiveRetentionDays ?? "—"} 天。读取权限与在线会话独立，下载仍检查正文和导出权限。`,
                                ),
                                disabled: !policy?.canArchive,
                                children: (
                                    <>
                                        <QueryTableToolbar
                                            filters={
                                                <Space style={{ maxWidth: "100%" }}>
                                                    <SearchInput
                                                        disabled={busy}
                                                        onSearch={(value, _, info) => {
                                                            if (info?.source !== "clear")
                                                                void checkArchiveRun(value);
                                                        }}
                                                        aria-label="待归档运行 ID"
                                                        placeholder="输入已结束的 Run ID"
                                                        value={runId}
                                                        onChange={(e) => {
                                                            setRunId(e.target.value);
                                                            requestId.current = undefined;
                                                        }}
                                                        style={{
                                                            width: "clamp(120px, 25vw, 360px)",
                                                        }}
                                                    />
                                                    <Checkbox
                                                        style={{ whiteSpace: "nowrap" }}
                                                        checked={includeContent}
                                                        disabled={!policy?.canReadContent}
                                                        onChange={(e) => {
                                                            setIncludeContent(e.target.checked);
                                                            requestId.current = undefined;
                                                        }}
                                                    >
                                                        包含可读取正文
                                                    </Checkbox>
                                                </Space>
                                            }
                                            actions={
                                                <>
                                                    <CreateButton
                                                        disabled={
                                                            !runId.trim() ||
                                                            !policy?.canExport ||
                                                            busy
                                                        }
                                                        onClick={() => void create()}
                                                    >
                                                        创建加密归档
                                                    </CreateButton>
                                                    {refreshAction}
                                                </>
                                            }
                                        />
                                        <Table
                                            rowKey="id"
                                            dataSource={archives}
                                            pagination={false}
                                            scroll={{ x: 900 }}
                                            columns={[
                                                { title: "归档 ID", dataIndex: "id" },
                                                { title: "运行", dataIndex: "runId" },
                                                {
                                                    title: "状态",
                                                    dataIndex: "status",
                                                    render: (v: string) => stateNames[v],
                                                },
                                                {
                                                    title: "内容",
                                                    render: (_, row) =>
                                                        row.includesContent ? "含正文" : "元数据",
                                                },
                                                { title: "密钥版本", dataIndex: "keyId" },
                                                {
                                                    title: "到期时间",
                                                    dataIndex: "expiresAt",
                                                    render: (v: string) =>
                                                        new Date(v).toLocaleString(),
                                                },
                                                {
                                                    title: "操作",
                                                    render: (_, row) => (
                                                        <Space wrap>
                                                            <RowActionButton
                                                                label="下载"
                                                                icon={<DownloadOutlined />}
                                                                disabled={
                                                                    busy ||
                                                                    row.status !== "ready" ||
                                                                    Date.parse(row.expiresAt) <=
                                                                        Date.now() ||
                                                                    !policy?.canExport ||
                                                                    (row.includesContent &&
                                                                        !policy?.canReadContent)
                                                                }
                                                                onClick={() =>
                                                                    void download(row.id)
                                                                }
                                                            />
                                                            <RowActionButton
                                                                label="校验 / 重加密"
                                                                icon={<LockOutlined />}
                                                                disabled={
                                                                    busy ||
                                                                    !policy?.canRotateKeys ||
                                                                    row.status === "purged"
                                                                }
                                                                onClick={() =>
                                                                    void action(async () => {
                                                                        await transport.rotateTraceArchive(
                                                                            row.id,
                                                                        );
                                                                        setNotice(
                                                                            "归档已校验并使用活动密钥重加密。",
                                                                        );
                                                                    })
                                                                }
                                                            />
                                                            <Popconfirm
                                                                title="移除此归档密文？服务端只允许已到期归档或没有文件的失败任务。"
                                                                onConfirm={() => {
                                                                    void action(async () => {
                                                                        await transport.purgeTraceArchive(
                                                                            row.id,
                                                                        );
                                                                    });
                                                                }}
                                                            >
                                                                <RowActionButton
                                                                    label="移除"
                                                                    icon={<DeleteOutlined />}
                                                                    danger
                                                                    disabled={
                                                                        busy ||
                                                                        row.status === "purged"
                                                                    }
                                                                />
                                                            </Popconfirm>
                                                        </Space>
                                                    ),
                                                },
                                            ]}
                                        />
                                        <ListPagination
                                            page={archiveCursors.length}
                                            total={loading || error ? undefined : archiveTotal}
                                            hasNext={!!nextCursor}
                                            loading={loading || busy}
                                            onChange={(next) =>
                                                setArchiveCursors((value) =>
                                                    next <= value.length
                                                        ? value.slice(0, next)
                                                        : [...value, nextCursor],
                                                )
                                            }
                                        />
                                    </>
                                ),
                            },
                            {
                                key: "keys",
                                label: "密钥轮换",
                                disabled: !policy?.canRotateKeys,
                                children: (
                                    <div className="trace-key-panel">
                                        <QueryTableToolbar
                                            filters={
                                                <Space wrap size={8}>
                                                    <Typography.Text type="secondary">
                                                        活动写入密钥
                                                    </Typography.Text>
                                                    <Tag>{inventory?.activeKeyId ?? "未配置"}</Tag>
                                                    <Tooltip title="密钥由部署侧 keyring 管理。页面展示版本及引用状态，退役前要求整个部署的在线引用清空，备份密钥按备份制度保留。">
                                                        <Button
                                                            type="text"
                                                            size="small"
                                                            style={{
                                                                color: "var(--assistant-brand, #1677ff)",
                                                            }}
                                                            icon={<InfoCircleOutlined />}
                                                            aria-label="查看密钥管理说明"
                                                        />
                                                    </Tooltip>
                                                </Space>
                                            }
                                            actions={
                                                <>
                                                    <Button
                                                        type="primary"
                                                        disabled={busy || !inventory?.activeKeyId}
                                                        onClick={() =>
                                                            void action(async () =>
                                                                setRotation(
                                                                    await transport.prepareTraceRotation(),
                                                                ),
                                                            )
                                                        }
                                                    >
                                                        预览在线正文重加密
                                                    </Button>
                                                    {refreshAction}
                                                </>
                                            }
                                        />
                                        <Table
                                            rowKey="id"
                                            dataSource={inventory?.keys ?? []}
                                            pagination={TABLE_PAGINATION}
                                            columns={[
                                                { title: "版本", dataIndex: "id" },
                                                {
                                                    title: "密钥已加载",
                                                    dataIndex: "available",
                                                    render: (available: boolean) =>
                                                        available ? (
                                                            <Tag color="success">已加载</Tag>
                                                        ) : (
                                                            <Tooltip title="该版本密钥未加载，关联正文或归档无法使用此密钥解密。">
                                                                <Tag color="error">密钥未加载</Tag>
                                                            </Tooltip>
                                                        ),
                                                },
                                                {
                                                    title: "本租户在线正文",
                                                    dataIndex: "livePayloads",
                                                },
                                                { title: "本租户归档", dataIndex: "archives" },
                                                {
                                                    title: "引用状态",
                                                    render: (_, row) =>
                                                        !row.available &&
                                                        (row.livePayloads > 0 ||
                                                            row.archives > 0) ? (
                                                            <Tag color="warning">
                                                                关联记录受影响
                                                            </Tag>
                                                        ) : (
                                                            <span>—</span>
                                                        ),
                                                },
                                                {
                                                    title: "全部署在线引用门禁",
                                                    dataIndex: "canRetire",
                                                    render: (v: boolean) =>
                                                        v ? "已清空，仍须检查备份" : "保留密钥",
                                                },
                                            ]}
                                        />
                                    </div>
                                ),
                            },
                        ]}
                    />
                </ProCard>
                <Modal
                    title="确认密钥轮换批次"
                    open={!!rotation}
                    onCancel={() => {
                        if (!busy) setRotation(undefined);
                    }}
                    confirmLoading={busy}
                    okButtonProps={{ disabled: !rotation?.spanCount }}
                    onOk={() =>
                        void action(async () => {
                            if (!rotation) return;
                            const result = await transport.executeTraceRotation(
                                rotation.id,
                                rotation.confirmationDigest,
                            );
                            setRotation(undefined);
                            setNotice(
                                `已重加密 ${result.rotatedSpans} 个步骤。归档需在归档列表单独重加密。`,
                            );
                        })
                    }
                >
                    <Typography.Paragraph>
                        目标版本：{rotation?.activeKeyId}；本批 {rotation?.spanCount ?? 0} 个步骤、
                        {rotation?.payloadCount ?? 0} 份旧版本正文。只更新加密信封，保留正文摘要。
                    </Typography.Paragraph>
                    <Typography.Text type="secondary">
                        确认在 {rotation ? new Date(rotation.expiresAt).toLocaleString() : "—"}{" "}
                        前有效。记录变化时整批拒绝，同一批次可安全重试。
                    </Typography.Text>
                </Modal>
            </main>
        </PageContainer>
    );
}
