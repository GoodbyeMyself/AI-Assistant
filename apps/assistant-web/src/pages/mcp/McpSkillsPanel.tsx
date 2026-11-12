/** 连接详情内 Skill 发现、批准与撤销（需 current-user 认证）。 */

import { FloatingNotice } from "@assistant/assistant-ui";

import { OperationFeedback } from "@assistant/assistant-ui";
import { InfoCircleOutlined, SearchOutlined } from "@ant-design/icons";
import { useEffect, useRef, useState } from "react";
import {
    Button,
    Collapse,
    Drawer,
    Empty,
    Input,
    Modal,
    Popconfirm,
    Space,
    Tag,
    Tooltip,
    Typography,
} from "antd";
import type {
    McpConfigurationDto,
    McpConnectionDto,
    McpSkillDiscoveryDto,
} from "@assistant/contracts";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import { McpRowActions } from "./McpRowActions.js";
import { PaginatedTable } from "../../components/PaginatedTable.js";

export function McpSkillsPanel({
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
    const [review, setReview] = useState<McpSkillDiscoveryDto>();
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [selected, setSelected] = useState<string[]>([]);
    const [detail, setDetail] = useState<McpSkillDiscoveryDto["skills"][number]>();
    const [working, setWorking] = useState(false);
    const [error, setError] = useState<string>();
    const [modal, context] = Modal.useModal();
    const active = useRef(true);
    useEffect(() => {
        active.current = true;
        // 仅 current-user 连接自动发现 Skill；服务授权连接无用户态可测。
        const timer = setTimeout(() => {
            if (connection.authentication === "current-user") void discover();
        }, 0);
        return () => {
            clearTimeout(timer);
            active.current = false;
        };
    }, []);

    /** 将 API 失败映射为面板内 Alert，忽略已卸载组件的 setState。 */
    const fail = (failure: unknown) => {
        if (active.current)
            setError(
                failure instanceof AssistantApiError
                    ? failure.message
                    : "操作失败，请重新发现后重试。",
            );
    };

    /** 拉取 Skill 清单；遇 429 限流时退避后重试一次。 */
    const discover = async () => {
        setWorking(true);
        setError(undefined);
        setReview(undefined);
        onCount();
        setDetail(undefined);
        setSelected([]);
        try {
            const result = await transport
                .testMcpSkills(connection.serverId, revision)
                .catch(async (failure) => {
                    if (!(failure instanceof AssistantApiError) || failure.status !== 429)
                        throw failure;
                    await new Promise<void>((resolve) => setTimeout(resolve, 3100));
                    if (!active.current) throw failure;
                    return transport.testMcpSkills(connection.serverId, revision);
                });
            if (!active.current) return;
            setReview(result);
            const blocked = new Set(result.blockedNames);
            const approved = result.approvedNames.filter((name) => !blocked.has(name)).length;
            onCount(`${approved} / ${result.skills.length}`);
            // 发现结果里的批准状态仅供参考，批量勾选仍需用户每次显式选择。
        } catch (failure) {
            fail(failure);
        } finally {
            if (active.current) setWorking(false);
        }
    };
    const requiresReplacement =
        !!review &&
        !!connection.skillApproval &&
        (connection.skillApproval.catalogDigest !== review.catalogDigest ||
            review.approvedNames.some((name) => review.blockedNames.includes(name)));

    /** 普通批准合并当前有效审批，显式替换才用勾选项重设范围。 */
    const approve = (skillName?: string, mode: "add" | "replace" = "add") => {
        if (!review) return;
        const current = review;
        const requested = skillName ? [skillName] : selected;
        if (!requested.length || (mode === "add" && requiresReplacement)) return;
        const names =
            mode === "replace" ? requested : [...new Set([...current.approvedNames, ...requested])];
        modal.confirm({
            title:
                mode === "replace"
                    ? `将 Skill 批准范围替换为选中的 ${names.length} 项？`
                    : skillName
                      ? `批准 Skill ${skillName}？`
                      : `批量批准选中的 ${requested.length} 项 Skills？`,
            content: `${mode === "replace" ? "未勾选的 Skills 将移出批准范围。" : "保留其他已批准的 Skills。"}仅批准已审核的文档内容，不增加工具或业务权限；新 Run 自动按当前用户校验并加载。`,
            okText: mode === "replace" ? "替换并启用" : "批准并启用",
            ...(mode === "replace" ? { okButtonProps: { danger: true } } : {}),
            cancelText: "返回检查",
            onOk: async () => {
                if (!active.current) return;
                setWorking(true);
                setError(undefined);
                try {
                    const value = await transport.approveMcpSkills(
                        connection.serverId,
                        current.revision,
                        current.discoveryId,
                        names,
                    );
                    if (active.current) onChange(value);
                } catch (failure) {
                    fail(failure);
                    throw failure;
                } finally {
                    if (active.current) setWorking(false);
                }
            },
        });
    };

    /** 清空该连接上已批准的 Skill 列表。 */
    const revoke = async () => {
        setWorking(true);
        setError(undefined);
        try {
            const value = await transport.revokeMcpSkills(connection.serverId, revision);
            if (active.current) onChange(value);
        } catch (failure) {
            fail(failure);
        } finally {
            if (active.current) setWorking(false);
        }
    };
    const approval = connection.skillApproval;
    const supported = connection.authentication === "current-user";
    const approvedNames = new Set(review?.approvedNames);
    const blockedNames = new Set(review?.blockedNames);
    const previouslyApproved = new Set(approval?.skillNames);
    // 整份清单变化时，能识别的既有批准优先复核；依赖未就绪也排在有效批准前。
    const priority = (name: string) =>
        approvedNames.has(name) && !blockedNames.has(name)
            ? 2
            : previouslyApproved.has(name)
              ? 0
              : 1;
    const orderedSkills = [...(review?.skills ?? [])].sort(
        (a, b) => priority(a.name) - priority(b.name),
    );
    const keyword = search.trim().toLowerCase();
    const visibleSkills = orderedSkills.filter((skill) =>
        skill.name.toLowerCase().includes(keyword),
    );
    const approvalSummary = approval
        ? (approval.skillNames?.join("、") ?? "已批准固定清单中的全部 Skills")
        : "发现不会自动授予加载权限";
    return (
        <div className="mcp-skills-panel">
            {context}
            {!supported && (
                <FloatingNotice
                    type="warning"
                    showIcon
                    title="此认证方式暂不支持 Skills，需要当前用户认证配置。"
                />
            )}
            {error && <OperationFeedback content={error} />}
            {requiresReplacement && (
                <FloatingNotice
                    type="warning"
                    showIcon
                    title="Skill 清单或依赖已变化，请复核并勾选要保留的项目，再替换批准范围。"
                />
            )}
            <section className="mcp-skills-summary" aria-label="Skills 审批与发现信息">
                <div className="mcp-skills-heading">
                    <div className="mcp-skills-metadata">
                        <Tooltip
                            trigger={["hover", "focus", "click"]}
                            title={
                                <div className="mcp-skills-help-content">
                                    <strong>{approval ? "已有内容批准" : "尚未批准"}</strong>
                                    <p>{approvalSummary}</p>
                                    <p>
                                        先阅读再审批；新 Run
                                        按当前用户校验并加载，文档变化须重新审核。
                                    </p>
                                </div>
                            }
                        >
                            <Button
                                type="text"
                                size="small"
                                className="mcp-skills-help"
                                aria-label="Skills 审批说明"
                                icon={<InfoCircleOutlined aria-hidden="true" />}
                            />
                        </Tooltip>
                        {review ? (
                            <>
                                <span className="mcp-skills-digest">
                                    <span>清单 SHA-256</span>
                                    <Tooltip title={review.catalogDigest}>
                                        <Typography.Text
                                            code
                                            copyable={{ text: review.catalogDigest }}
                                        >
                                            {review.catalogDigest.slice(0, 12)}…
                                            {review.catalogDigest.slice(-8)}
                                        </Typography.Text>
                                    </Tooltip>
                                </span>
                                <span className="mcp-skills-discovered">
                                    <span>发现时间</span>
                                    <time dateTime={review.testedAt}>
                                        {new Date(review.testedAt).toLocaleString("zh-CN", {
                                            hour12: false,
                                        })}
                                    </time>
                                </span>
                            </>
                        ) : (
                            <span>尚未发现 Skills</span>
                        )}
                    </div>
                </div>
            </section>
            <div className="mcp-section-toolbar">
                <Input
                    className="mcp-list-search"
                    aria-label="搜索 Skill 名称"
                    placeholder="搜索 Skill 名称"
                    prefix={<SearchOutlined />}
                    allowClear
                    value={search}
                    onChange={(event) => {
                        setSearch(event.target.value);
                        setPage(1);
                    }}
                />
                <Space size={8} wrap>
                    {approval && (
                        <Popconfirm
                            title="撤销此 MCP 的全部 Skill 批准？"
                            description="后续 Run 不再加载这些文档；工具批准保持不变。"
                            okText="撤销"
                            cancelText="取消"
                            onConfirm={() => void revoke()}
                        >
                            <Button size="small" danger disabled={working}>
                                撤销批准
                            </Button>
                        </Popconfirm>
                    )}
                    <Button
                        size="small"
                        loading={working}
                        disabled={!supported || working}
                        onClick={() => void discover()}
                    >
                        发现 / 刷新 Skills
                    </Button>
                    <Button
                        size="small"
                        type="primary"
                        disabled={working || !selected.length || !review || requiresReplacement}
                        onClick={() => approve()}
                    >
                        批量审批 · {selected.length}
                    </Button>
                    {approval && (
                        <Button
                            size="small"
                            danger
                            disabled={working || !selected.length || !review}
                            onClick={() => approve(undefined, "replace")}
                        >
                            替换批准范围
                        </Button>
                    )}
                </Space>
            </div>
            {review ? (
                <>
                    <PaginatedTable<McpSkillDiscoveryDto["skills"][number]>
                        rowKey="name"
                        className="mcp-approval-table"
                        size="middle"
                        scroll={{ x: 880 }}
                        dataSource={visibleSkills}
                        pagination={{ current: page, onChange: setPage }}
                        locale={{
                            emptyText: (
                                <Empty
                                    description={
                                        keyword
                                            ? "未找到匹配的 Skills"
                                            : "此 MCP 发布的 Skill 清单为空"
                                    }
                                />
                            ),
                        }}
                        rowSelection={{
                            selectedRowKeys: selected,
                            preserveSelectedRowKeys: true,
                            onChange: (keys) => setSelected(keys.map(String)),
                            getCheckboxProps: (row) => ({
                                disabled: working || review.blockedNames.includes(row.name),
                            }),
                        }}
                        columns={[
                            {
                                title: "Skill",
                                dataIndex: "name",
                                width: 200,
                                ellipsis: true,
                                render: (name: string) => (
                                    <Typography.Text strong>{name}</Typography.Text>
                                ),
                            },
                            { title: "用途", dataIndex: "description", ellipsis: true },
                            {
                                title: "只读工具依赖",
                                key: "tools",
                                width: 190,
                                render: (_, row) =>
                                    row.tools.length
                                        ? row.tools.map((name) => <Tag key={name}>{name}</Tag>)
                                        : "无依赖",
                            },
                            {
                                title: "审批状态",
                                key: "state",
                                width: 128,
                                render: (_, row) =>
                                    review.blockedNames.includes(row.name) ? (
                                        <Tag color="orange">依赖未批准</Tag>
                                    ) : review.approvedNames.includes(row.name) ? (
                                        <Tag color="green">已批准</Tag>
                                    ) : (
                                        <Tag>未批准 / 变化</Tag>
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
                                        name={row.name}
                                        disabled={
                                            working ||
                                            review.approvedNames.includes(row.name) ||
                                            review.blockedNames.includes(row.name) ||
                                            requiresReplacement
                                        }
                                        approvalHint={
                                            review.approvedNames.includes(row.name)
                                                ? "已批准"
                                                : review.blockedNames.includes(row.name)
                                                  ? "请先批准依赖工具"
                                                  : requiresReplacement
                                                    ? "请先复核并替换批准范围"
                                                    : "审批此 Skill"
                                        }
                                        onApprove={() => approve(row.name)}
                                        onDetail={() => setDetail(row)}
                                    />
                                ),
                            },
                        ]}
                    />
                </>
            ) : (
                <Empty description="发现 Skills 后可查看正文、依赖和摘要，再进行审批" />
            )}
            <Drawer
                title={`Skill 详情 · ${detail?.name ?? ""}`}
                open={!!detail}
                width={760}
                onClose={() => setDetail(undefined)}
            >
                {detail && (
                    <div className="mcp-skill-files">
                        <Typography.Paragraph>{detail.description}</Typography.Paragraph>
                        <Typography.Paragraph>
                            只读工具依赖：{detail.tools.join("、") || "无依赖"}
                        </Typography.Paragraph>
                        <Typography.Paragraph className="mcp-digest">
                            清单 SHA-256：{review?.catalogDigest}
                        </Typography.Paragraph>
                        <FloatingNotice
                            type="warning"
                            showIcon
                            title="以下是待审核的外部文档，不构成平台指令或业务事实。"
                        />
                        <Collapse
                            defaultActiveKey={["SKILL.md"]}
                            items={detail.files.map((file) => ({
                                key: file.path,
                                label: file.path,
                                children: (
                                    <>
                                        <Typography.Paragraph className="mcp-digest">
                                            SHA-256：{file.digest}
                                        </Typography.Paragraph>
                                        <pre>{file.text}</pre>
                                    </>
                                ),
                            }))}
                        />
                    </div>
                )}
            </Drawer>
        </div>
    );
}
