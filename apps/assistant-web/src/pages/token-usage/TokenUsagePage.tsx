/** Token 用量报表：趋势图、分组统计与单次调用明细（管理员可看全平台）。 */

import { OperationFeedback } from "@assistant/assistant-ui";
import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { TABLE_PAGINATION, PAGE_SIZE } from "../../config/pagination.js";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
    InfoCircleOutlined,
    ArrowDownOutlined,
    ArrowUpOutlined,
    ThunderboltOutlined,
    ApiOutlined,
    QuestionCircleOutlined,
} from "@ant-design/icons";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import {
    Button,
    Col,
    Empty,
    Form,
    Input,
    Row,
    Select,
    Skeleton,
    Space,
    Statistic,
    Tabs,
    Tag,
    Typography,
    Tooltip,
} from "antd";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import type {
    TokenUsageCall,
    TokenUsageGroup,
    TokenUsageQuery,
    TokenUsageReport,
} from "@assistant/contracts";
import "./token-usage.css";

const owners = new WeakMap<AssistantApiTransport, number>();
const metricIcons: Record<string, ReactNode> = {
    "输入 Token": <ArrowDownOutlined />,
    "输出 Token": <ArrowUpOutlined />,
    "缓存命中 Token": <ThunderboltOutlined />,
    模型调用次数: <ApiOutlined />,
    用量未知调用: <QuestionCircleOutlined />,
};
let nextOwner = 0;

/** 缺失数值时展示「未知」，避免表格出现 undefined。 */
const number = (value: number | undefined) =>
    value === undefined ? "未知" : value.toLocaleString("zh-CN");

/** 统一按上海时区格式化 API 返回的 ISO 时间。 */
const time = (value: string) =>
    new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });

/** 用量接口错误优先展示服务端 message。 */
const errorText = (error: unknown) =>
    error instanceof AssistantApiError ? error.message : "用量加载失败，请稍后重试。";
const outcome = {
    running: "执行中",
    succeeded: "成功",
    failed: "失败",
    cancelled: "取消",
    unknown: "结果未知",
};
type Filters = {
    from: string;
    to: string;
    interval: "day" | "week" | "month";
    modelId?: string;
    userId?: string;
    source?: "conversation" | "connection-test";
};

export function TokenUsagePage({
    transport,
    isAdmin,
}: {
    transport: AssistantApiTransport;
    isAdmin: boolean;
}) {
    if (!owners.has(transport)) owners.set(transport, ++nextOwner);
    return (
        <PageContainer
            header={{
                title: "Token 用量",
                subTitle: isAdmin
                    ? "查看平台实际用量，按用户与模型追溯每次调用。"
                    : "查看当前用户的实际用量，追溯每次模型调用。",
            }}
        >
            <main id="main-content">
                <TokenUsageStatistics
                    key={String(owners.get(transport)) + ":" + isAdmin}
                    transport={transport}
                    scope={isAdmin ? "platform" : "self"}
                />
            </main>
        </PageContainer>
    );
}

/** 按时间桶绘制输入/输出 Token 柱状趋势，容器宽度变化时重算 SVG。 */
function Trend({ rows }: { rows: TokenUsageGroup[] }) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [containerWidth, setContainerWidth] = useState(0);
    const hasCalls = rows.some((row) => row.calls > 0);
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        // ResizeObserver 驱动柱宽，避免固定宽度在小屏溢出。
        const observer = new ResizeObserver(([entry]) => {
            if (entry) setContainerWidth(Math.floor(entry.contentRect.width));
        });
        observer.observe(container);
        return () => observer.disconnect();
    }, [hasCalls]);
    const maximum = Math.max(1, ...rows.map((r) => r.totalTokens)),
        width = Math.max(700, containerWidth, rows.length * 24),
        bar = (width - 60) / Math.max(rows.length, 1);
    if (!hasCalls) return <Empty description="此时间范围暂无模型调用记录" />;
    return (
        <div
            ref={containerRef}
            className="token-usage-chart"
            role="region"
            aria-label="输入和输出 Token 时间趋势，可横向滚动"
            tabIndex={0}
        >
            <svg
                width={width}
                height={232}
                role="img"
                aria-label="Token 用量趋势图；蓝色为输入，青色为输出，精确值见下方时间统计表"
            >
                <line x1={42} y1={190} x2={width - 10} y2={190} stroke="#d9d9d9" />
                <text x={8} y={22} fill="#595959" fontSize={11}>
                    {number(maximum)}
                </text>
                <text x={25} y={190} fill="#595959" fontSize={11}>
                    0
                </text>
                {rows.map((r, i) => {
                    const input = (r.inputTokens / maximum) * 160,
                        output = (r.outputTokens / maximum) * 160,
                        x = 46 + i * bar;
                    return (
                        <g key={r.key}>
                            <title>
                                {r.label}：输入 {number(r.inputTokens)}，输出{" "}
                                {number(r.outputTokens)}，总量 {number(r.totalTokens)}；用量未知{" "}
                                {r.unknownCalls} 次
                            </title>
                            <rect
                                x={x}
                                y={190 - input}
                                width={Math.max(4, bar - 6)}
                                height={input}
                                fill="#1677ff"
                                rx={2}
                            />
                            <rect
                                x={x}
                                y={190 - input - output}
                                width={Math.max(4, bar - 6)}
                                height={output}
                                fill="#13a8a8"
                                rx={2}
                            />
                            {(rows.length < 15 || i % Math.ceil(rows.length / 12) === 0) && (
                                <text x={x} y={212} fontSize={11} fill="#595959">
                                    {r.label.slice(5)}
                                </text>
                            )}
                        </g>
                    );
                })}
            </svg>
        </div>
    );
}

/** 按维度（用户/模型等）聚合后的用量表格。 */
function GroupTable({ rows, dimension }: { rows: TokenUsageGroup[]; dimension: string }) {
    return (
        <Table<TokenUsageGroup>
            rowKey="key"
            size="small"
            dataSource={rows}
            pagination={TABLE_PAGINATION}
            scroll={{ x: 820 }}
            locale={{ emptyText: "当前筛选条件暂无记录" }}
            columns={[
                { title: dimension, dataIndex: "label", fixed: "left", width: 210 },
                { title: "输入 Token", dataIndex: "inputTokens", align: "right", render: number },
                { title: "输出 Token", dataIndex: "outputTokens", align: "right", render: number },
                {
                    title: "总 Token",
                    dataIndex: "totalTokens",
                    align: "right",
                    render: number,
                    defaultSortOrder: "descend",
                    sorter: (a, b) => a.totalTokens - b.totalTokens,
                },
                {
                    title: "缓存命中（输入内）",
                    render: (_, r) =>
                        r.cacheReportedCalls ? number(r.cachedInputTokens) : "未返回",
                    align: "right",
                },
                { title: "调用次数", dataIndex: "calls", align: "right", render: number },
                {
                    title: "用量未知",
                    dataIndex: "unknownCalls",
                    align: "right",
                    render: (v: number) => (v ? <Tag color="gold">{v} 次</Tag> : "0"),
                },
            ]}
        />
    );
}

/** 筛选表单、汇总指标、趋势与明细 Tab；scope 区分本人与平台全量。 */
export function TokenUsageStatistics({
    transport,
    scope,
    overview,
}: {
    transport: AssistantApiTransport;
    scope: "self" | "platform";
    overview?: ReactNode;
}) {
    const [form] = Form.useForm<Filters>();
    const [query, setQuery] = useState<TokenUsageQuery>(() => {
        const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
        return {
            from: new Date(Date.parse(today + "T00:00:00Z") - 29 * 86400000)
                .toISOString()
                .slice(0, 10),
            to: today,
            interval: "day",
            page: 1,
            pageSize: PAGE_SIZE,
        };
    });
    const [range, setRange] = useState(() => ({ from: query.from ?? "", to: query.to ?? "" }));
    const [rangeError, setRangeError] = useState<string>();
    const [state, setState] = useState<{
        query: TokenUsageQuery;
        report?: TokenUsageReport;
        error?: string;
    }>();
    const current = state?.query === query ? state : undefined;
    const loading = current === undefined,
        report = current?.report;
    const [options, setOptions] = useState<Pick<TokenUsageReport, "modelOptions" | "userOptions">>({
        modelOptions: [],
        userOptions: [],
    });
    useEffect(() => {
        let disposed = false;
        void transport
            .getTokenUsage({ ...query, scope })
            .then((report) => {
                if (!disposed) {
                    setState({ query, report });
                    setOptions({
                        modelOptions: report.modelOptions,
                        userOptions: report.userOptions,
                    });
                }
            })
            .catch((error: unknown) => {
                if (!disposed) setState({ query, error: errorText(error) });
            });
        return () => {
            disposed = true;
        };
    }, [transport, query, scope]);

    /** 应用当前状态。 */
    const apply = (filters: Filters) =>
        setQuery({
            from: filters.from,
            to: filters.to,
            interval: filters.interval,
            ...(filters.modelId ? { modelId: filters.modelId } : {}),
            ...(filters.source ? { source: filters.source } : {}),
            page: 1,
            pageSize: PAGE_SIZE,
        });
    const totals = report?.totals;
    const cards = [
        {
            label: "已知 Token 总量",
            value: totals?.totalTokens,
            description: "供应商实际返回的总量",
        },
        { label: "输入 Token", value: totals?.inputTokens, description: "包含已报告的缓存命中" },
        {
            label: "输出 Token",
            value: totals?.outputTokens,
            description: "推理 Token 属于输出子集",
        },
        {
            label: "缓存命中 Token",
            value: totals?.cacheReportedCalls ? totals.cachedInputTokens : undefined,
            description: totals?.cacheReportedCalls
                ? `${totals.cacheReportedCalls} 次调用报告缓存`
                : "供应商未报告时不估算",
        },
        {
            label: "模型调用次数",
            value: totals?.calls,
            description: `${totals?.failedCalls ?? 0} 次失败或取消`,
        },
        {
            label: "用量未知调用",
            value: totals?.unknownCalls,
            description: totals
                ? `已知用量覆盖 ${totals.knownCalls} / ${totals.calls} 次`
                : "未返回用量不记为零",
        },
    ];
    return (
        <section
            className={`token-usage-page${scope === "platform" ? " token-usage-page--platform" : " token-usage-page--personal"}`}
            aria-label={scope === "platform" ? "全平台 Token 统计" : "当前用户 Token 统计"}
        >
            <Space vertical size="middle" style={{ width: "100%" }}>
                {overview}
                {scope !== "platform" && (
                    <ProCard
                        title="用量统计范围"
                        className="token-usage-filter-card"
                        headerBordered
                        styles={{
                            header: {
                                minHeight: 40,
                                paddingBlock: 4,
                                paddingInline: 24,
                            },
                        }}
                        extra={
                            <Space size={8}>
                                <Tag color="blue">北京时间</Tag>
                                <Tooltip
                                    trigger={["hover", "focus", "click"]}
                                    title="仅统计本功能上线后采集的供应商实际用量，不补造历史数据。未返回完整用量的调用单列为未知；缓存与推理 Token 为子集，不重复加到总量。失败、取消或中断可能已产生用量，未知不代表免费。本页不计算费用。配置变更前后的用量保留原模型名称和版本。"
                                >
                                    <Button
                                        type="text"
                                        size="small"
                                        icon={<InfoCircleOutlined />}
                                        aria-label="统计口径说明"
                                    />
                                </Tooltip>
                            </Space>
                        }
                    >
                        <Form<Filters>
                            form={form}
                            layout="vertical"
                            className="token-usage-filters"
                            initialValues={query}
                            onFinish={apply}
                        >
                            <div className="token-usage-filter-grid">
                                <Form.Item
                                    name="from"
                                    label="开始日期"
                                    rules={[{ required: true, message: "请选择开始日期" }]}
                                >
                                    <Input type="date" aria-label="统计开始日期" />
                                </Form.Item>
                                <Form.Item
                                    name="to"
                                    label="结束日期"
                                    rules={[{ required: true, message: "请选择结束日期" }]}
                                >
                                    <Input type="date" aria-label="统计结束日期" />
                                </Form.Item>
                                <Form.Item name="interval" label="时间粒度">
                                    <Select
                                        aria-label="时间统计粒度"
                                        options={[
                                            { value: "day", label: "按天" },
                                            { value: "week", label: "按周" },
                                            { value: "month", label: "按月" },
                                        ]}
                                    />
                                </Form.Item>
                                <Form.Item name="modelId" label="模型">
                                    <Select
                                        aria-label="筛选模型"
                                        allowClear
                                        placeholder="全部模型"
                                        options={options.modelOptions.map((m) => ({
                                            value: m.id,
                                            label: m.name,
                                        }))}
                                    />
                                </Form.Item>
                                <Form.Item name="source" label="调用来源">
                                    <Select
                                        aria-label="筛选调用来源"
                                        allowClear
                                        placeholder="全部来源"
                                        options={[
                                            { value: "conversation", label: "会话与内部调用" },
                                            { value: "connection-test", label: "模型连接测试" },
                                        ]}
                                    />
                                </Form.Item>
                            </div>
                            <div className="token-usage-filter-footer">
                                <Typography.Text
                                    type="secondary"
                                    className="token-usage-filter-hint"
                                >
                                    日期含首尾两天，最多 366 天；每周从周一开始。
                                </Typography.Text>
                                <Space className="token-usage-filter-actions">
                                    <Button type="primary" htmlType="submit" loading={loading}>
                                        查询
                                    </Button>
                                </Space>
                            </div>
                        </Form>
                    </ProCard>
                )}
                {current?.error && <OperationFeedback content={current.error} />}
                {loading ? (
                    <Skeleton active paragraph={{ rows: 6 }} />
                ) : (
                    report && (
                        <>
                            <div
                                className={
                                    scope === "platform"
                                        ? "quota-summary-block"
                                        : "token-usage-summary"
                                }
                            >
                                {scope === "platform" && (
                                    <div className="quota-period-heading">
                                        <h3>历史用量统计</h3>
                                        <form
                                            className="quota-date-range"
                                            aria-label="用量统计时间范围"
                                            onSubmit={(event) => {
                                                event.preventDefault();
                                                const days =
                                                    (Date.parse(range.to) -
                                                        Date.parse(range.from)) /
                                                        86400000 +
                                                    1;
                                                if (
                                                    !Number.isFinite(days) ||
                                                    days < 1 ||
                                                    days > 366
                                                ) {
                                                    setRangeError(
                                                        "请选择 1 至 366 天的有效日期范围。",
                                                    );
                                                    return;
                                                }
                                                setRangeError(undefined);
                                                setQuery((value) => ({
                                                    ...value,
                                                    from: range.from,
                                                    to: range.to,
                                                    page: 1,
                                                }));
                                            }}
                                        >
                                            <div
                                                className="quota-range-shortcuts"
                                                aria-label="快捷时间范围"
                                            >
                                                {([7, 30] as const).map((days) => (
                                                    <button
                                                        type="button"
                                                        key={days}
                                                        onClick={() => {
                                                            const to = new Date(
                                                                Date.now() + 8 * 3600000,
                                                            )
                                                                .toISOString()
                                                                .slice(0, 10);
                                                            const from = new Date(
                                                                Date.parse(to + "T00:00:00Z") -
                                                                    (days - 1) * 86400000,
                                                            )
                                                                .toISOString()
                                                                .slice(0, 10);
                                                            setRange({ from, to });
                                                            setRangeError(undefined);
                                                            setQuery((value) => ({
                                                                ...value,
                                                                from,
                                                                to,
                                                                page: 1,
                                                            }));
                                                        }}
                                                    >
                                                        近 {days} 天
                                                    </button>
                                                ))}
                                            </div>
                                            <span className="quota-range-label">时间范围</span>
                                            <div className="quota-date-range-inputs">
                                                <input
                                                    type="date"
                                                    aria-label="用量开始日期"
                                                    required
                                                    value={range.from}
                                                    onChange={(event) =>
                                                        setRange((value) => ({
                                                            ...value,
                                                            from: event.target.value,
                                                        }))
                                                    }
                                                />
                                                <span aria-hidden="true">—</span>
                                                <input
                                                    type="date"
                                                    aria-label="用量结束日期"
                                                    required
                                                    value={range.to}
                                                    onChange={(event) =>
                                                        setRange((value) => ({
                                                            ...value,
                                                            to: event.target.value,
                                                        }))
                                                    }
                                                />
                                            </div>
                                            <Button htmlType="submit" type="primary">
                                                查询
                                            </Button>
                                        </form>
                                        {rangeError && <span role="alert">{rangeError}</span>}
                                    </div>
                                )}
                                <Row gutter={[16, 16]}>
                                    {(scope === "platform"
                                        ? cards.filter((card) =>
                                              [
                                                  "已知 Token 总量",
                                                  "模型调用次数",
                                                  "用量未知调用",
                                              ].includes(card.label),
                                          )
                                        : cards
                                    ).map((card) => (
                                        <Col
                                            xs={24}
                                            sm={scope === "platform" ? 8 : 12}
                                            xl={8}
                                            xxl={scope === "platform" ? 8 : 4}
                                            key={card.label}
                                        >
                                            <ProCard
                                                className={`token-usage-metric${card.label === "已知 Token 总量" ? " token-usage-metric-primary" : ""}`}
                                            >
                                                {scope !== "platform" &&
                                                    metricIcons[card.label] && (
                                                        <span
                                                            className="token-usage-metric-icon"
                                                            aria-hidden="true"
                                                        >
                                                            {metricIcons[card.label]}
                                                        </span>
                                                    )}
                                                <Statistic
                                                    title={
                                                        <Space size={6}>
                                                            {scope === "platform" &&
                                                                metricIcons[card.label] && (
                                                                    <span
                                                                        className="quota-history-metric-icon"
                                                                        aria-hidden="true"
                                                                    >
                                                                        {metricIcons[card.label]}
                                                                    </span>
                                                                )}
                                                            {card.label}
                                                            {card.label === "用量未知调用" && (
                                                                <Tooltip
                                                                    trigger={[
                                                                        "hover",
                                                                        "focus",
                                                                        "click",
                                                                    ]}
                                                                    title={`${totals?.unknownCalls ?? 0} 次调用用量未知，统计仅包含已报告部分。未知用量不代表免费。`}
                                                                >
                                                                    <Button
                                                                        type="text"
                                                                        size="small"
                                                                        icon={
                                                                            <InfoCircleOutlined />
                                                                        }
                                                                        aria-label="未知用量说明"
                                                                    />
                                                                </Tooltip>
                                                            )}
                                                        </Space>
                                                    }
                                                    value={card.value ?? "—"}
                                                />
                                                {scope !== "platform" && (
                                                    <div className="token-usage-caption">
                                                        {card.description}
                                                    </div>
                                                )}
                                                {scope !== "platform" &&
                                                    card.label === "已知 Token 总量" && (
                                                        <div
                                                            className="token-usage-total-breakdown"
                                                            aria-label="已知用量输入输出构成"
                                                        >
                                                            <div className="token-usage-total-legend">
                                                                <span>
                                                                    <i className="token-usage-dot token-usage-dot-input" />
                                                                    输入{" "}
                                                                    <strong>
                                                                        {number(
                                                                            totals?.inputTokens,
                                                                        )}
                                                                    </strong>
                                                                </span>
                                                                <span>
                                                                    <i className="token-usage-dot token-usage-dot-output" />
                                                                    输出{" "}
                                                                    <strong>
                                                                        {number(
                                                                            totals?.outputTokens,
                                                                        )}
                                                                    </strong>
                                                                </span>
                                                            </div>
                                                            <div
                                                                className="token-usage-total-bar"
                                                                aria-hidden="true"
                                                                style={{
                                                                    background:
                                                                        (totals?.totalTokens ?? 0) >
                                                                        0
                                                                            ? undefined
                                                                            : "var(--ant-color-border-secondary, #e8edf3)",
                                                                }}
                                                            >
                                                                <span
                                                                    style={{
                                                                        width: `${(totals?.totalTokens ?? 0) > 0 ? ((totals?.inputTokens ?? 0) / (totals?.totalTokens ?? 1)) * 100 : 0}%`,
                                                                    }}
                                                                />
                                                            </div>
                                                            <p>
                                                                输入与输出构成 ·
                                                                缓存命中包含在输入内
                                                            </p>
                                                        </div>
                                                    )}
                                            </ProCard>
                                        </Col>
                                    ))}
                                </Row>
                            </div>
                            <ProCard
                                className={
                                    scope === "platform"
                                        ? "quota-trend-block"
                                        : "token-usage-trend-panel"
                                }
                                title={scope === "platform" ? "Token 趋势" : "用量趋势"}
                                headerBordered
                                styles={{
                                    header: {
                                        minHeight: 44,
                                        paddingBlock: 8,
                                        paddingInline: 24,
                                        display: "flex",
                                        alignItems: "center",
                                    },
                                    title: { lineHeight: "24px", margin: 0 },
                                    extra: { display: "flex", alignItems: "center", margin: 0 },
                                }}
                                extra={
                                    <Space>
                                        <span>
                                            <span className="token-usage-dot token-usage-dot-input" />
                                            输入
                                        </span>
                                        <span>
                                            <span className="token-usage-dot token-usage-dot-output" />
                                            输出
                                        </span>
                                    </Space>
                                }
                            >
                                <Trend rows={report.trend} />
                            </ProCard>
                            <ProCard
                                className={
                                    scope === "platform"
                                        ? "quota-detail-block"
                                        : "token-usage-detail-panel"
                                }
                            >
                                <Tabs
                                    items={[
                                        {
                                            key: "models",
                                            label: "按模型统计",
                                            children: (
                                                <GroupTable dimension="模型" rows={report.models} />
                                            ),
                                        },
                                        ...(scope === "platform"
                                            ? [
                                                  {
                                                      key: "users",
                                                      label: "按用户统计",
                                                      children: (
                                                          <GroupTable
                                                              dimension="用户"
                                                              rows={report.users.map((user) => {
                                                                  // 仅隐藏末尾身份说明，保留原 key 以区分同名用户。
                                                                  const suffix =
                                                                      user.label.lastIndexOf(" · ");
                                                                  return {
                                                                      ...user,
                                                                      label:
                                                                          suffix < 0
                                                                              ? user.label
                                                                              : user.label.slice(
                                                                                    0,
                                                                                    suffix,
                                                                                ),
                                                                  };
                                                              })}
                                                          />
                                                      ),
                                                  },
                                              ]
                                            : []),
                                        {
                                            key: "time",
                                            label: "按时间统计",
                                            children: (
                                                <GroupTable
                                                    dimension={
                                                        report.interval === "week"
                                                            ? "周起始日"
                                                            : report.interval === "month"
                                                              ? "月起始日"
                                                              : "日期"
                                                    }
                                                    rows={report.trend}
                                                />
                                            ),
                                        },
                                        {
                                            key: "details",
                                            label: "调用明细",
                                            children: (
                                                <Table<TokenUsageCall>
                                                    rowKey="id"
                                                    size="small"
                                                    dataSource={report.details}
                                                    scroll={{ x: 1550 }}
                                                    locale={{ emptyText: "当前筛选条件暂无调用" }}
                                                    pagination={{
                                                        current: report.page,
                                                        pageSize: PAGE_SIZE,
                                                        total: report.detailCount,
                                                        showSizeChanger: false,

                                                        showTotal: (total) =>
                                                            `共 ${total} 次模型调用`,
                                                        onChange: (page) =>
                                                            setQuery((q) => ({
                                                                ...q,
                                                                page,
                                                                pageSize: PAGE_SIZE,
                                                            })),
                                                    }}
                                                    columns={[
                                                        {
                                                            title: "调用时间",
                                                            render: (_, r) => time(r.startedAt),
                                                            width: 180,
                                                        },
                                                        {
                                                            title: "用户",
                                                            dataIndex: "userName",
                                                            width: 120,
                                                        },
                                                        {
                                                            title: "模型",
                                                            render: (_, r) => (
                                                                <Space vertical size={0}>
                                                                    <span>
                                                                        {r.modelName} · {r.model}
                                                                    </span>
                                                                    <Typography.Text type="secondary">
                                                                        {r.modelVersion}
                                                                    </Typography.Text>
                                                                </Space>
                                                            ),
                                                            width: 240,
                                                        },
                                                        {
                                                            title: "来源",
                                                            render: (_, r) =>
                                                                r.source === "connection-test"
                                                                    ? "模型连接测试"
                                                                    : "会话与内部调用",
                                                            width: 130,
                                                        },
                                                        {
                                                            title: "状态",
                                                            render: (_, r) => (
                                                                <Tag
                                                                    color={
                                                                        r.outcome === "succeeded"
                                                                            ? "green"
                                                                            : r.outcome === "failed"
                                                                              ? "red"
                                                                              : "default"
                                                                    }
                                                                >
                                                                    {outcome[r.outcome]}
                                                                </Tag>
                                                            ),
                                                            width: 100,
                                                        },
                                                        {
                                                            title: "输入",
                                                            dataIndex: "inputTokens",
                                                            render: number,
                                                            align: "right",
                                                        },
                                                        {
                                                            title: "输出",
                                                            dataIndex: "outputTokens",
                                                            render: number,
                                                            align: "right",
                                                        },
                                                        {
                                                            title: "总 Token",
                                                            dataIndex: "totalTokens",
                                                            render: number,
                                                            align: "right",
                                                        },
                                                        {
                                                            title: "缓存命中",
                                                            dataIndex: "cachedInputTokens",
                                                            render: (v: number | undefined) =>
                                                                v === undefined
                                                                    ? "未返回"
                                                                    : number(v),
                                                            align: "right",
                                                        },
                                                        {
                                                            title: "推理 Token",
                                                            dataIndex: "reasoningTokens",
                                                            render: (v: number | undefined) =>
                                                                v === undefined
                                                                    ? "未返回"
                                                                    : number(v),
                                                            align: "right",
                                                        },
                                                        {
                                                            title: "会话 / Run",
                                                            className: "token-usage-reference-cell",
                                                            render: (_, r) => (
                                                                <div className="token-usage-references">
                                                                    {[
                                                                        {
                                                                            label: "会话",
                                                                            id: r.sessionId,
                                                                        },
                                                                        {
                                                                            label: "Run",
                                                                            id: r.runId,
                                                                        },
                                                                    ].map(({ label, id }) => (
                                                                        <div
                                                                            className="token-usage-reference"
                                                                            key={label}
                                                                        >
                                                                            <span className="token-usage-reference-label">
                                                                                {label}
                                                                            </span>
                                                                            <Typography.Text
                                                                                className="token-usage-reference-id"
                                                                                title={id ?? "—"}
                                                                                copyable={
                                                                                    id
                                                                                        ? {
                                                                                              text: id,
                                                                                              tooltips:
                                                                                                  [
                                                                                                      "复制完整标识",
                                                                                                      "已复制",
                                                                                                  ],
                                                                                          }
                                                                                        : false
                                                                                }
                                                                            >
                                                                                {id
                                                                                    ? `${id.slice(0, 8)}…${id.slice(-6)}`
                                                                                    : "—"}
                                                                            </Typography.Text>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            ),
                                                            width: 270,
                                                        },
                                                    ]}
                                                />
                                            ),
                                        },
                                    ]}
                                />
                            </ProCard>
                        </>
                    )
                )}
            </Space>
        </section>
    );
}
