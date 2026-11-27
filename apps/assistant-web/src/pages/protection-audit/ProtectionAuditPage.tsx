/** 脱敏审计入口与按 MCP 来源分页查询保护处理记录。 */

import { FloatingNotice } from "@assistant/assistant-ui";

import { OperationFeedback } from "@assistant/assistant-ui";
import { ListPagination } from "../../components/ListPagination.js";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import {
    Button,
    Descriptions,
    Drawer,
    Empty,
    Tooltip,
    Select,
    Space,
    Table,
    Tag,
    Typography,
} from "antd";
import { SearchInput } from "../../components/SearchInput.js";
import { InfoCircleOutlined } from "@ant-design/icons";
import { useEffect, useState } from "react";
import {
    AssistantApiError,
    type AssistantApiTransport,
    type ProtectionAuditRecord,
    type ProtectionAuditSource,
} from "@assistant/assistant-transport";
import "./protection-audit.css";

export function ProtectionAuditPage({
    transport,
    isAdmin,
}: {
    transport: AssistantApiTransport;
    isAdmin: boolean;
}) {
    return (
        <PageContainer header={{ title: "脱敏审计", subTitle: "查看业务 MCP 的数据保护处理记录" }}>
            {isAdmin ? (
                <AuditRecords transport={transport} />
            ) : (
                <FloatingNotice type="info" showIcon title="需要平台管理员权限" />
            )}
        </PageContainer>
    );
}

const sourceStatus = {
    ready: "已同步",
    pending: "待首次同步",
    delayed: "同步延迟",
    disabled: "已停用",
    removed: "已移除",
} satisfies Record<ProtectionAuditSource["status"], string>;

/** 筛选、游标分页加载审计行，并在抽屉展示安全摘要。 */
function AuditRecords({ transport }: { transport: AssistantApiTransport }) {
    const [sources, setSources] = useState<ProtectionAuditSource[]>([]);
    const [serverId, setServerId] = useState<string>();
    const [sourceError, setSourceError] = useState("");
    const [retryMessage, setRetryMessage] = useState("");
    const [retrying, setRetrying] = useState(false);
    const [sourceVersion, setSourceVersion] = useState(0);
    const source = sources.find((item) => item.serverId === serverId);
    useEffect(() => {
        let active = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        // 状态刷新与历史查询独立，来源离线时仍可查看已入库记录。
        const refresh = async () => {
            try {
                const result = await transport.getProtectionAuditSources();
                if (active) {
                    setSources(result.items);
                    setSourceError("");
                }
            } catch {
                if (active) setSourceError("MCP 来源列表加载失败。");
            } finally {
                if (active) timer = setTimeout(() => void refresh(), 5000);
            }
        };
        void refresh();
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [transport, sourceVersion]);

    /** 只提交当前选择的来源标识，由后端核对批准状态。 */
    async function retrySource(id: string) {
        setRetrying(true);
        setRetryMessage("");
        try {
            await transport.retryProtectionAuditSource(id);
            setRetryMessage("已请求后台重试。");
            setSourceVersion((value) => value + 1);
        } catch (reason) {
            setRetryMessage(
                reason instanceof AssistantApiError ? reason.message : "重试请求失败。",
            );
        } finally {
            setRetrying(false);
        }
    }

    const [toolInput, setToolInput] = useState("");
    const [sourceInput, setSourceInput] = useState<string>();
    const [statusInput, setStatusInput] = useState<"processed" | "blocked">();
    const [tool, setTool] = useState("");
    const [status, setStatus] = useState<"processed" | "blocked" | undefined>();
    const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
    const [version, setVersion] = useState(0);
    const [rows, setRows] = useState<ProtectionAuditRecord[]>([]);
    const [next, setNext] = useState<string>();
    const [total, setTotal] = useState<number>();
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    const [selected, setSelected] = useState<ProtectionAuditRecord>();
    const before = cursors.at(-1);
    useEffect(() => {
        let active = true;
        setLoading(true);
        setError("");
        void transport
            .getProtectionAudit({
                ...(serverId ? { serverId } : {}),
                limit: 10,
                ...(tool ? { tool } : {}),
                ...(status ? { status } : {}),
                ...(before ? { before } : {}),
            })
            .then((result) => {
                if (active) {
                    setRows(result.items);
                    setNext(result.nextCursor);
                    setTotal(result.total);
                }
            })
            .catch((reason: unknown) => {
                if (active) {
                    setRows([]);
                    setNext(undefined);
                    setTotal(undefined);
                    setError(
                        reason instanceof AssistantApiError ? reason.message : "审计记录加载失败。",
                    );
                }
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [transport, tool, status, before, version, serverId]);
    function search(value: string) {
        setCursors([undefined]);
        setSelected(undefined);
        setRetryMessage("");
        setServerId(sourceInput);
        setTool(value.trim());
        setStatus(statusInput);
        setVersion((current) => current + 1);
    }

    return (
        <main id="main-content" className="protection-audit-page">
            <ProCard className="protection-audit-card">
                <form
                    className="protection-audit-filters"
                    onSubmit={(event) => {
                        event.preventDefault();
                        search(toolInput);
                    }}
                >
                    <Select
                        aria-label="MCP 审计来源"
                        placeholder="选择 MCP 来源"
                        value={sourceInput ?? null}
                        allowClear
                        options={sources.map((item) => ({
                            value: item.serverId,
                            label: `${item.name} · ${sourceStatus[item.status]}`,
                        }))}
                        onChange={setSourceInput}
                    />
                    <Select
                        aria-label="处理状态"
                        placeholder="全部状态"
                        allowClear
                        value={statusInput ?? null}
                        options={[
                            { value: "processed", label: "处理完成" },
                            { value: "blocked", label: "已阻止" },
                        ]}
                        onChange={setStatusInput}
                    />
                    <SearchInput
                        aria-label="工具名称"
                        placeholder="工具名称，例如 get_data_source"
                        value={toolInput}
                        onChange={(event) => setToolInput(event.target.value)}
                        onSearch={(value, _, info) => {
                            if (info?.source !== "clear") search(value);
                        }}
                    />
                    <Space>
                        <Button
                            onClick={() => {
                                setSourceInput(undefined);
                                setToolInput("");
                                setStatusInput(undefined);
                                setServerId(undefined);
                                setTool("");
                                setStatus(undefined);
                                setCursors([undefined]);
                                setSelected(undefined);
                                setRetryMessage("");
                                setVersion((current) => current + 1);
                            }}
                        >
                            重置
                        </Button>
                    </Space>
                </form>
                {sourceError && <OperationFeedback content={sourceError} />}
                {error ? <OperationFeedback content={error} /> : null}
                {source && (
                    <section className="protection-audit-sync" aria-label="来源同步">
                        <Space wrap size={[12, 8]}>
                            <Typography.Text strong>来源同步</Typography.Text>
                            <Tag
                                color={
                                    source.status === "ready"
                                        ? "success"
                                        : source.status === "delayed"
                                          ? "warning"
                                          : "default"
                                }
                            >
                                {sourceStatus[source.status]}
                            </Tag>
                            {source.lastSyncedAt && (
                                <Typography.Text type="secondary">
                                    最近同步 {new Date(source.lastSyncedAt).toLocaleString("zh-CN")}
                                </Typography.Text>
                            )}
                            <Typography.Text type="secondary">
                                {source.status === "ready" ? "待同步" : "上次采样待同步"}{" "}
                                {source.pendingCount ?? "未知"}
                            </Typography.Text>
                            {source.oldestPendingAt && (
                                <Typography.Text type="secondary">
                                    最早待同步{" "}
                                    {new Date(source.oldestPendingAt).toLocaleString("zh-CN")}
                                </Typography.Text>
                            )}
                            {source.errorCode === "AUDIT_SOURCE_CHANGED" && (
                                <Typography.Text type="warning">
                                    来源已变化，请核对部署配置。
                                </Typography.Text>
                            )}
                            {retryMessage && <Typography.Text>{retryMessage}</Typography.Text>}
                        </Space>
                        {source.canRetry && (
                            <Button
                                size="small"
                                loading={retrying}
                                onClick={() => void retrySource(source.serverId)}
                            >
                                重试同步
                            </Button>
                        )}
                    </section>
                )}
                <Table<ProtectionAuditRecord>
                    rowKey={(record) => `${record.serverId}:${record.id}`}
                    dataSource={rows}
                    loading={loading}
                    pagination={false}
                    scroll={{ x: 850 }}
                    locale={{ emptyText: <Empty description="暂无记录" /> }}
                    columns={[
                        {
                            title: "处理时间",
                            dataIndex: "timestamp",
                            render: (value: string) =>
                                new Date(value).toLocaleString("zh-CN", { hour12: false }),
                        },
                        {
                            title: "工具",
                            dataIndex: "tool",
                            render: (value: string) => (
                                <Typography.Text code>{value}</Typography.Text>
                            ),
                        },
                        {
                            title: "处理状态",
                            dataIndex: "status",
                            render: (value: ProtectionAuditRecord["status"]) => (
                                <Tag color={value === "processed" ? "green" : "red"}>
                                    {value === "processed" ? "处理完成" : "已阻止"}
                                </Tag>
                            ),
                        },
                        { title: "遮盖", dataIndex: "masked" },
                        { title: "移除", dataIndex: "removed" },
                        {
                            title: "策略摘要",
                            dataIndex: "policyDigest",
                            render: (value: string, record: ProtectionAuditRecord) => (
                                <Button
                                    type="link"
                                    className="protection-audit-policy-link"
                                    onClick={() => setSelected(record)}
                                    aria-label={`查看 ${record.tool} 此次处理的审计摘要`}
                                >
                                    {value.slice(0, 12)}…
                                </Button>
                            ),
                        },
                        { title: "MCP 来源", dataIndex: "serverName" },
                    ]}
                />
                <ListPagination
                    page={cursors.length}
                    total={loading ? undefined : total}
                    hasNext={!!next}
                    loading={loading}
                    onChange={(page) =>
                        setCursors((value) =>
                            page <= value.length ? value.slice(0, page) : [...value, next],
                        )
                    }
                />
            </ProCard>
            <Drawer
                title="脱敏审计详情"
                closable={{ placement: "end" }}
                open={selected !== undefined}
                onClose={() => setSelected(undefined)}
                size={640}
                destroyOnHidden
            >
                {selected && (
                    <Space vertical size={20} style={{ width: "100%" }}>
                        <Descriptions
                            column={1}
                            size="small"
                            items={[
                                { key: "tool", label: "工具", children: selected.tool },
                                {
                                    key: "time",
                                    label: "处理时间",
                                    children: new Date(selected.timestamp).toLocaleString("zh-CN", {
                                        hour12: false,
                                    }),
                                },
                                {
                                    key: "digest",
                                    label: "策略摘要",
                                    children: (
                                        <Typography.Text
                                            copyable={{ text: selected.policyDigest }}
                                            title={selected.policyDigest}
                                            style={{ overflowWrap: "anywhere" }}
                                        >
                                            {selected.policyDigest.slice(
                                                0,
                                                Math.ceil(selected.policyDigest.length / 2),
                                            )}
                                            …
                                        </Typography.Text>
                                    ),
                                },
                                {
                                    key: "counts",
                                    label: "处理数量",
                                    children: `遮盖 ${selected.masked} · 移除 ${selected.removed}`,
                                },
                                {
                                    key: "snapshot",
                                    label: "规则快照",
                                    children:
                                        selected.policySnapshot?.version ??
                                        (selected.snapshotStatus === "redacted"
                                            ? "规则正文已隐藏"
                                            : "未采集规则正文"),
                                },
                            ]}
                        />
                        {selected.policySnapshot && (
                            <Table
                                size="small"
                                pagination={false}
                                tableLayout="fixed"
                                scroll={{ x: 500 }}
                                className="protection-audit-rules-table"
                                rowKey={(rule) =>
                                    JSON.stringify([rule.target, rule.action, rule.description])
                                }
                                dataSource={selected.policySnapshot.rules}
                                locale={{ emptyText: "该策略未声明规则" }}
                                columns={[
                                    {
                                        title: (
                                            <span className="protection-audit-scope-heading">
                                                字段 / 范围
                                                <Tooltip title="字段名表示针对指定字段的规则；通用标签表示按敏感类型匹配的通用保护规则。">
                                                    <Button
                                                        type="text"
                                                        size="small"
                                                        icon={<InfoCircleOutlined />}
                                                        aria-label="查看字段与范围说明"
                                                    />
                                                </Tooltip>
                                            </span>
                                        ),
                                        dataIndex: "target",
                                        width: 150,
                                        render: (target: string) => {
                                            const common = /^通用[：:]\s*(.+)$/.exec(target);
                                            return common ? (
                                                <Tag
                                                    color="blue"
                                                    className="protection-audit-rule-target"
                                                >
                                                    {target}
                                                </Tag>
                                            ) : (
                                                <Typography.Text code>{target}</Typography.Text>
                                            );
                                        },
                                    },
                                    { title: "处理方式", dataIndex: "action", width: 100 },
                                    { title: "规则正文", dataIndex: "description" },
                                ]}
                            />
                        )}
                    </Space>
                )}
            </Drawer>
        </main>
    );
}
