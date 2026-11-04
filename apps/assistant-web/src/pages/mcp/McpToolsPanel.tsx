/** MCP工具面板模块，负责 pages/mcp 下的实现。 */

import { useEffect, useRef, useState } from "react";
import {
    Alert,
    Button,
    Card,
    Collapse,
    Descriptions,
    Drawer,
    Empty,
    Modal,
    Space,
    Tag,
    Typography,
} from "antd";
import type { McpConfigurationDto, McpConnectionDto, McpDiscoveryDto } from "@assistant/contracts";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import { McpRowActions } from "./McpRowActions.js";
import { PaginatedTable } from "../../components/PaginatedTable.js";

type ToolRow = McpDiscoveryDto["tools"][number];
const riskLabels = { read: "查询", write: "新增 / 编辑", destructive: "删除 / 破坏性操作" };

/** 渲染MCP工具面板组件。 */
export function McpToolsPanel({
    connection,
    revision,
    transport,
    onChange,
}: {
    connection: McpConnectionDto;
    revision: number;
    transport: AssistantApiTransport;
    onChange: (configuration: McpConfigurationDto) => void;
}) {
    const [review, setReview] = useState<McpDiscoveryDto>();
    const [selected, setSelected] = useState<string[]>([]);
    const [detail, setDetail] = useState<ToolRow>();
    const [working, setWorking] = useState(false);
    const [error, setError] = useState<string>();
    const [modal, context] = Modal.useModal();
    const active = useRef(true);
    useEffect(() => {
        active.current = true;
        const timer = setTimeout(() => void discover(), 0);
        return () => {
            clearTimeout(timer);
            active.current = false;
        };
    }, []);

    /** 提供discover。 */
    const discover = async () => {
        setWorking(true);
        setError(undefined);
        setReview(undefined);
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
    const singleBlocked =
        !!review &&
        connection.approvals.some(
            (approval) =>
                !review.tools.some((tool) => tool.toolName === approval.toolName && tool.approved),
        );

    /** 批准当前状态。 */
    const approve = (toolName?: string) => {
        if (!review) return;
        const current = review;
        const names = toolName
            ? [
                  ...new Set([
                      ...current.tools.filter((tool) => tool.approved).map((tool) => tool.toolName),
                      toolName,
                  ]),
              ]
            : [...selected];
        if (!names.length || (toolName && singleBlocked)) return;
        const writeCount = current.tools.filter(
            (tool) => names.includes(tool.toolName) && tool.riskLevel !== "read",
        ).length;
        modal.confirm({
            title: toolName ? `批准工具 ${toolName}？` : `批量批准 ${names.length} 个工具？`,
            content: `${toolName ? "保留其余摘要匹配的已批准工具。" : "本次勾选将替换此 MCP 的工具批准范围。"}提交后启用连接；其中 ${writeCount} 个工具具有写入能力，业务写入仍须原有权限与二次确认。`,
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
            {error && <Alert type="error" showIcon role="alert" title={error} />}
            {singleBlocked && (
                <Alert
                    type="warning"
                    showIcon
                    title="原批准工具有变化或缺失，请核对整个列表后使用批量审批。"
                />
            )}
            <div className="mcp-section-toolbar mcp-tools-toolbar">
                <Space wrap>
                    <Button loading={working} disabled={working} onClick={() => void discover()}>
                        刷新工具
                    </Button>
                    <Button
                        type="primary"
                        disabled={working || !review || !selected.length}
                        onClick={() => approve()}
                    >
                        批量审批 · {selected.length}
                    </Button>
                </Space>
            </div>
            <PaginatedTable<ToolRow>
                rowKey="toolName"
                className="mcp-approval-table"
                size="middle"
                loading={working}
                dataSource={review?.tools ?? []}
                locale={{ emptyText: <Empty description="暂无发现结果，请刷新工具" /> }}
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
                            ) : connection.approvals.some(
                                  (tool) => tool.toolName === row.toolName,
                              ) ? (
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
                                { key: "server", label: "所属 MCP", children: connection.name },
                                {
                                    key: "digest",
                                    label: "Schema SHA-256",
                                    children: (
                                        <Typography.Text className="mcp-digest" copyable>
                                            {detail.schemaDigest}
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
