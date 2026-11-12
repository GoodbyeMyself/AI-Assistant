/** 连接详情内工具发现、风险展示与批准/替换批准范围。 */

import { FloatingNotice } from "@assistant/assistant-ui";

import { OperationFeedback } from "@assistant/assistant-ui";
import { SearchOutlined } from "@ant-design/icons";
import { useEffect, useRef, useState } from "react";
import {
    Button,
    Card,
    Collapse,
    Descriptions,
    Drawer,
    Empty,
    Input,
    Modal,
    Space,
    Tag,
    Typography,
} from "antd";
import type { McpConfigurationDto, McpConnectionDto, McpDiscoveryDto } from "@assistant/contracts";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import { McpRowActions } from "./McpRowActions.js";
import { PaginatedTable } from "../../components/PaginatedTable.js";
import { toolApprovalNames } from "./tool-approval-selection.js";

type ToolRow = McpDiscoveryDto["tools"][number];
const riskLabels = { read: "查询", write: "新增 / 编辑", destructive: "删除 / 破坏性操作" };

export function McpToolsPanel({
    connection,
    revision,
    transport,
    onChange,
    onCount,
}: {
    connection: McpConnectionDto;
    revision: number;
    transport: AssistantApiTransport;
    onChange: (configuration: McpConfigurationDto) => void;
    onCount: (count?: string) => void;
}) {
    const [review, setReview] = useState<McpDiscoveryDto>();
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [selected, setSelected] = useState<string[]>([]);
    const [detail, setDetail] = useState<ToolRow>();
    const [working, setWorking] = useState(false);
    const [error, setError] = useState<string>();
    const [modal, context] = Modal.useModal();
    const active = useRef(true);
    useEffect(() => {
        active.current = true;
        // 挂载后异步 discover，卸载时取消 in-flight 结果写入。
        const timer = setTimeout(() => void discover(), 0);
        return () => {
            clearTimeout(timer);
            active.current = false;
        };
    }, []);

    /** 调用 testMcpConnection 拉取工具清单；429 时短暂退避再试一次。 */
    const discover = async () => {
        setWorking(true);
        setError(undefined);
        setReview(undefined);
        onCount();
        setSelected([]);
        setDetail(undefined);
        try {
            const result = await transport
                .testMcpConnection(connection.serverId, revision)
                .catch(async (failure) => {
                    if (!(failure instanceof AssistantApiError) || failure.status !== 429)
                        throw failure;
                    await new Promise<void>((resolve) => setTimeout(resolve, 3100));
                    if (!active.current) throw failure;
                    return transport.testMcpConnection(connection.serverId, revision);
                });
            if (!active.current) return;
            setReview(result);
            onCount(
                `${result.tools.filter((tool) => tool.approved).length} / ${result.tools.length}`,
            );
        } catch (failure) {
            if (active.current)
                setError(
                    failure instanceof AssistantApiError
                        ? failure.message
                        : "工具发现失败，请重试。",
                );
        } finally {
            if (active.current) setWorking(false);
        }
    };
    const savedNames = new Set(connection.approvals.map((tool) => tool.toolName));
    // 已变化与未批准的工具先进入分页，同组保持发现顺序。
    const priority = (tool: ToolRow) => (tool.approved ? 2 : savedNames.has(tool.toolName) ? 0 : 1);
    const orderedTools = [...(review?.tools ?? [])].sort((a, b) => priority(a) - priority(b));
    const keyword = search.trim().toLowerCase();
    const visibleTools = orderedTools.filter((tool) =>
        tool.toolName.toLowerCase().includes(keyword),
    );
    const singleBlocked =
        !!review &&
        connection.approvals.some(
            (approval) =>
                !review.tools.some((tool) => tool.toolName === approval.toolName && tool.approved),
        );

    /** 二次确认后提交批准列表；replace 模式会撤销未勾选的既有批准。 */
    const approve = (toolName?: string, mode: "add" | "replace" = "add") => {
        if (!review) return;
        const current = review;
        const requested = toolName ? [toolName] : selected;
        const names = toolApprovalNames(current.tools, requested, mode);
        if (!names.length || (toolName && singleBlocked)) return;
        const writeCount = current.tools.filter(
            (tool) => names.includes(tool.toolName) && tool.riskLevel !== "read",
        ).length;
        modal.confirm({
            title:
                mode === "replace"
                    ? "替换工具批准范围？"
                    : toolName
                      ? `批准工具 ${toolName}？`
                      : `批准所选 ${requested.length} 个工具？`,
            content: `${mode === "replace" ? "仅保留本次勾选的工具，未勾选的已批准工具将被撤销。" : "保留所有分页中摘要匹配的已批准工具，追加本次勾选。"}提交后共批准 ${names.length} 个工具并启用连接；其中 ${writeCount} 个工具具有写入能力，业务写入仍须原有权限与二次确认。`,
            okText: "批准并启用",
            cancelText: "返回检查",
            onOk: async () => {
                if (!active.current) return;
                setWorking(true);
                setError(undefined);
                try {
                    const value = await transport.approveMcpTools(
                        connection.serverId,
                        current.revision,
                        current.discoveryId,
                        names,
                    );
                    if (active.current) onChange(value);
                } catch (failure) {
                    if (active.current)
                        setError(
                            failure instanceof AssistantApiError
                                ? failure.message
                                : "审批失败，请重新发现后重试。",
                        );
                    throw failure;
                } finally {
                    if (active.current) setWorking(false);
                }
            },
        });
    };
    return (
        <div className="mcp-skills-panel">
            {context}
            {error && <OperationFeedback content={error} />}
            {singleBlocked && (
                <FloatingNotice
                    type="warning"
                    showIcon
                    title="原批准工具有变化或缺失，请核对整个列表后使用批量审批。"
                />
            )}
            <div className="mcp-section-toolbar">
                <Input
                    className="mcp-list-search"
                    aria-label="搜索工具名称"
                    placeholder="搜索工具名称"
                    prefix={<SearchOutlined />}
                    allowClear
                    value={search}
                    onChange={(event) => {
                        setSearch(event.target.value);
                        setPage(1);
                    }}
                />
                <Space wrap>
                    <Button loading={working} disabled={working} onClick={() => void discover()}>
                        刷新工具
                    </Button>
                    <Button
                        type="primary"
                        disabled={working || !review || !selected.length}
                        onClick={() => approve()}
                    >
                        批量批准 · {selected.length}
                    </Button>
                    {connection.approvals.length > 0 && (
                        <Button
                            danger
                            disabled={working || !review || !selected.length}
                            onClick={() => approve(undefined, "replace")}
                        >
                            替换批准范围
                        </Button>
                    )}
                </Space>
            </div>
            <PaginatedTable<ToolRow>
                rowKey="toolName"
                className="mcp-approval-table"
                size="middle"
                loading={working}
                dataSource={visibleTools}
                pagination={{ current: page, onChange: setPage }}
                locale={{
                    emptyText: (
                        <Empty
                            description={
                                review && keyword ? "未找到匹配的工具" : "暂无发现结果，请刷新工具"
                            }
                        />
                    ),
                }}
                scroll={{ x: 800 }}
                rowSelection={{
                    selectedRowKeys: selected,
                    preserveSelectedRowKeys: true,
                    onChange: (keys) => setSelected(keys.map(String)),
                    getCheckboxProps: () => ({ disabled: working }),
                }}
                columns={[
                    { title: "工具", dataIndex: "toolName", width: 220, ellipsis: true },
                    {
                        title: "操作风险",
                        dataIndex: "riskLevel",
                        width: 136,
                        render: (risk: ToolRow["riskLevel"]) => (
                            <Tag
                                color={
                                    risk === "read" ? "blue" : risk === "write" ? "orange" : "red"
                                }
                            >
                                {risk === "destructive" ? "高风险删除" : riskLabels[risk]}
                            </Tag>
                        ),
                    },
                    {
                        title: "审批状态",
                        dataIndex: "approved",
                        width: 112,
                        render: (approved: boolean, row) =>
                            approved ? (
                                <Tag color="green">已批准</Tag>
                            ) : savedNames.has(row.toolName) ? (
                                <Tag color="orange">已变化</Tag>
                            ) : (
                                <Tag>未批准</Tag>
                            ),
                    },
                    {
                        title: "操作",
                        key: "actions",
                        width: 104,
                        align: "center",
                        fixed: "right",
                        render: (_, row) => (
                            <McpRowActions
                                name={row.toolName}
                                disabled={working || row.approved || singleBlocked}
                                approvalHint={
                                    row.approved
                                        ? "已批准"
                                        : singleBlocked
                                          ? "请先批量复核变更"
                                          : "审批此工具"
                                }
                                onApprove={() => approve(row.toolName)}
                                onDetail={() => setDetail(row)}
                            />
                        ),
                    },
                ]}
            />
            <Drawer
                title="工具详情"
                open={!!detail}
                onClose={() => setDetail(undefined)}
                width={760}
            >
                {detail && (
                    <div className="mcp-skill-files mcp-tool-detail">
                        <Card size="small">
                            <Typography.Title level={4} className="mcp-tool-detail-name">
                                {detail.toolName}
                            </Typography.Title>
                            <Space wrap>
                                <Tag
                                    color={
                                        detail.riskLevel === "read"
                                            ? "blue"
                                            : detail.riskLevel === "write"
                                              ? "orange"
                                              : "red"
                                    }
                                >
                                    {riskLabels[detail.riskLevel]}
                                </Tag>
                                <Tag color={detail.approved ? "green" : "default"}>
                                    {detail.approved ? "已批准" : "未批准 / 已变化"}
                                </Tag>
                            </Space>
                            <Typography.Paragraph className="mcp-tool-detail-description">
                                {detail.description || "暂无工具说明"}
                            </Typography.Paragraph>
                        </Card>
                        <Descriptions
                            bordered
                            size="small"
                            column={1}
                            items={[
                                {
                                    key: "server",
                                    label: "所属 MCP",
                                    children: (
                                        <Typography.Text
                                            className="mcp-tool-detail-value"
                                            copyable={{ text: connection.name }}
                                        >
                                            <span
                                                className="mcp-tool-detail-value-text"
                                                title={connection.name}
                                            >
                                                {connection.name}
                                            </span>
                                        </Typography.Text>
                                    ),
                                },
                                {
                                    key: "digest",
                                    label: "Schema SHA-256",
                                    children: (
                                        <Typography.Text
                                            className="mcp-tool-detail-value mcp-digest"
                                            copyable={{ text: detail.schemaDigest }}
                                        >
                                            <span
                                                className="mcp-tool-detail-value-text"
                                                title={detail.schemaDigest}
                                            >
                                                {detail.schemaDigest.slice(0, 12)}…
                                                {detail.schemaDigest.slice(-12)}
                                            </span>
                                        </Typography.Text>
                                    ),
                                },
                            ]}
                        />
                        <Collapse
                            key={detail.toolName}
                            items={[
                                {
                                    key: "input",
                                    label: "输入 Schema",
                                    extra: (
                                        <Typography.Text type="secondary">请求参数</Typography.Text>
                                    ),
                                    children: (
                                        <pre>{JSON.stringify(detail.inputSchema, null, 2)}</pre>
                                    ),
                                },
                                {
                                    key: "output",
                                    label: "输出 Schema",
                                    extra: (
                                        <Typography.Text type="secondary">响应结构</Typography.Text>
                                    ),
                                    children: (
                                        <pre>{JSON.stringify(detail.outputSchema, null, 2)}</pre>
                                    ),
                                },
                            ]}
                        />
                    </div>
                )}
            </Drawer>
        </div>
    );
}
