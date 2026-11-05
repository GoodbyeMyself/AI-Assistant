/** 脱敏审计入口与按 MCP 来源分页查询保护处理记录。 */

import { ListPagination } from "../../components/ListPagination.js";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import {
    Alert,
    Button,
    Descriptions,
    Drawer,
    Empty,
    Input,
    Select,
    Space,
    Table,
    Tag,
    Typography,
} from "antd";
import { useEffect, useState } from "react";
import {
    AssistantApiError,
    type AssistantApiTransport,
    type ProtectionAuditRecord,
} from "@assistant/assistant-transport";
import "./protection-audit.css";

const snapshotError = "审计记录缺少有效的规则快照，请确认平台后端与 MCP 已更新并使用新格式记录。";

/** 记录需携带可解析的 policySnapshot，否则详情页无法还原当时规则。 */
function hasRuleSnapshot(record: ProtectionAuditRecord): boolean {
    const snapshot = record.policySnapshot;
    return Boolean(
        snapshot &&
        typeof snapshot.version === "string" &&
        snapshot.version.length > 0 &&
        Array.isArray(snapshot.rules) &&
        snapshot.rules.every(
            (rule) =>
                rule &&
                typeof rule.target === "string" &&
                typeof rule.action === "string" &&
                typeof rule.description === "string",
        ),
    );
}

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
                <Alert type="info" showIcon title="需要平台管理员权限" />
            )}
        </PageContainer>
    );
}

/** 筛选、游标分页加载审计行，并在抽屉展示规则快照与处理结果。 */
function AuditRecords({ transport }: { transport: AssistantApiTransport }) {
    const [sources, setSources] = useState<{ value: string; label: string }[]>([]);
    const [serverId, setServerId] = useState<string>();
    const [sourceError, setSourceError] = useState("");
    useEffect(() => {
        let active = true;
        void transport
            .getMcpConfiguration()
            .then((configuration) => {
                if (active)
                    setSources(
                        configuration.connections
                            .filter((item) => item.enabled)
                            .map((item) => ({ value: item.serverId, label: item.name })),
                    );
            })
            .catch(() => {
                if (active) setSourceError("MCP 来源列表加载失败，请刷新重试。");
            });
        return () => {
            active = false;
        };
    }, [transport]);
    const [toolInput, setToolInput] = useState("");
    const [tool, setTool] = useState("");
    const [status, setStatus] = useState<"processed" | "blocked" | undefined>();
    const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
    const [version, setVersion] = useState(0);
    const [rows, setRows] = useState<ProtectionAuditRecord[]>([]);
    const [next, setNext] = useState<string>();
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
                    if (!result.items.every(hasRuleSnapshot)) {
                        setRows([]);
                        setNext(undefined);
                        setSelected(undefined);
                        setError(snapshotError);
                        return;
                    }
                    setRows(result.items);
                    setNext(result.nextCursor);
                }
            })
            .catch((reason: unknown) => {
                if (active) {
                    setRows([]);
                    setNext(undefined);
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
    return (
        <main id="main-content" className="protection-audit-page">
            <Alert
                className="protection-audit-notice"
                type="info"
                showIcon
                title={
                    <span className="protection-audit-notice-text">
                        <strong>记录说明</strong>
                        <span>
                            记录反映 MCP
                            的脱敏处理，不代表业务操作最终成功；数量仅统计配置字段规则。历史文件不在此页面展示。
                        </span>
                    </span>
                }
            />
            <ProCard className="protection-audit-card">
                <div className="protection-audit-header">
                    <div>
                        <Typography.Title level={4}>处理记录</Typography.Title>
                        <Typography.Text type="secondary">仅展示当前租户的安全摘要</Typography.Text>
                    </div>
                </div>
                <Space wrap className="protection-audit-filters">
                    <Select
                        aria-label="MCP 审计来源"
                        placeholder="选择 MCP 来源"
                        style={{ minWidth: 200 }}
                        value={serverId ?? null}
                        options={sources}
                        onChange={(value: string) => {
                            setCursors([undefined]);
                            setSelected(undefined);
                            setRows([]);
                            setServerId(value);
                        }}
                    />
                    {sourceError && <Typography.Text type="danger">{sourceError}</Typography.Text>}
                    <Input.Search
                        aria-label="工具名称"
                        placeholder="工具名称，例如 get_data_source"
                        value={toolInput}
                        allowClear
                        onChange={(event) => {
                            setToolInput(event.target.value);
                            if (!event.target.value) {
                                setCursors([undefined]);
                                setTool("");
                                setVersion((value) => value + 1);
                            }
                        }}
                        onSearch={(value) => {
                            setCursors([undefined]);
                            setTool(value.trim());
                            setVersion((current) => current + 1);
                        }}
                    />
                    <Select
                        aria-label="处理状态"
                        placeholder="全部状态"
                        allowClear
                        value={status}
                        options={[
                            { value: "processed", label: "处理完成" },
                            { value: "blocked", label: "已阻止" },
                        ]}
                        onChange={(value: "processed" | "blocked" | undefined) => {
                            setCursors([undefined]);
                            setStatus(value);
                        }}
                    />
                </Space>
                {error ? <Alert type="error" showIcon title={error} /> : null}
                <Table<ProtectionAuditRecord>
                    rowKey="id"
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
                                    onClick={() => {
                                        if (!hasRuleSnapshot(record)) {
                                            setSelected(undefined);
                                            setError(snapshotError);
                                            return;
                                        }
                                        setSelected(record);
                                    }}
                                    aria-label={`查看 ${record.tool} 此次处理的脱敏规则`}
                                >
                                    {value.slice(0, 12)}…
                                </Button>
                            ),
                        },
                        {
                            title: "操作者引用",
                            dataIndex: "actorRef",
                            render: (value: string) => (
                                <Typography.Text copyable={{ text: value }}>
                                    {value.slice(0, 12)}…
                                </Typography.Text>
                            ),
                        },
                    ]}
                />
                <ListPagination
                    page={cursors.length}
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
                title="脱敏规则详情"
                open={selected !== undefined}
                onClose={() => setSelected(undefined)}
                size={640}
                destroyOnHidden
            >
                {selected && hasRuleSnapshot(selected) && (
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
                                    key: "version",
                                    label: "策略版本",
                                    children: selected.policySnapshot.version,
                                },
                            ]}
                        />
                        {
                            <>
                                <Alert
                                    type="info"
                                    showIcon
                                    title={
                                        <>
                                            以下为本次处理时保存的规则快照，不代表每条规则均命中；
                                            <br />
                                            处理数量仅统计配置字段规则，不包含原始字段值。
                                        </>
                                    }
                                />
                                <Table
                                    size="small"
                                    pagination={false}
                                    tableLayout="fixed"
                                    className="protection-audit-rules-table"
                                    rowKey={(row) => row.target}
                                    dataSource={selected.policySnapshot.rules}
                                    locale={{ emptyText: "该策略未声明规则" }}
                                    columns={[
                                        {
                                            title: "字段 / 范围",
                                            dataIndex: "target",
                                            width: 150,
                                            render: (value: string) => (
                                                <Typography.Text
                                                    style={{ overflowWrap: "anywhere" }}
                                                >
                                                    {value}
                                                </Typography.Text>
                                            ),
                                        },
                                        { title: "处理方式", dataIndex: "action", width: 90 },
                                        {
                                            title: "规则",
                                            dataIndex: "description",
                                            render: (value: string) => (
                                                <span
                                                    className="protection-audit-rule-ellipsis"
                                                    title={value}
                                                >
                                                    {value}
                                                </span>
                                            ),
                                        },
                                    ]}
                                />
                            </>
                        }
                    </Space>
                )}
            </Drawer>
        </main>
    );
}
