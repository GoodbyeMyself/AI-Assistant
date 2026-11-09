/** Token 用量报表：趋势图、分组统计与单次调用明细（管理员可看全平台）。 */

import { OperationFeedback } from "@assistant/assistant-ui";
import { PAGE_SIZE } from "../../config/pagination.js";
import type { ReactNode } from "react";
import { InfoCircleOutlined } from "@ant-design/icons";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { Button, Form, Input, Select, Skeleton, Space, Tag, Typography, Tooltip } from "antd";
import type { AssistantApiTransport } from "@assistant/assistant-transport";
import { useTokenUsageQuery, type Filters } from "./useTokenUsageQuery.js";
import { UsageSummary } from "./UsageSummary.js";
import { UsageTrend } from "./UsageTrend.js";
import { UsageBreakdown } from "./UsageBreakdown.js";
import "./token-usage.css";

const owners = new WeakMap<AssistantApiTransport, number>();
let nextOwner = 0;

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
    const {
        query,
        setQuery,
        range,
        setRange,
        rangeError,
        setRangeError,
        current,
        loading,
        report,
        options,
        apply,
    } = useTokenUsageQuery(transport, scope);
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
                                <UsageSummary report={report} scope={scope} />
                            </div>
                            <UsageTrend report={report} scope={scope} />
                            <UsageBreakdown
                                report={report}
                                scope={scope}
                                onPageChange={(page) =>
                                    setQuery((q) => ({ ...q, page, pageSize: PAGE_SIZE }))
                                }
                            />
                        </>
                    )
                )}
            </Space>
        </section>
    );
}
