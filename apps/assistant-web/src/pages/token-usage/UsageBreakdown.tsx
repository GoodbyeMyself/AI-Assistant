/** 按模型、用户和时间分组，以及单次调用明细入口。 */
import { ProCard } from "@ant-design/pro-components";
import { Tabs, Tag } from "antd";
import type { TokenUsageGroup, TokenUsageReport } from "@assistant/contracts";
import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { TABLE_PAGINATION } from "../../config/pagination.js";
import { number } from "./usage-format.js";
import { UsageDetails } from "./UsageDetails.js";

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

/** 渲染当前报表的分组和调用明细。 */
export function UsageBreakdown({
    report,
    scope,
    onPageChange,
    loading,
}: {
    report: TokenUsageReport;
    scope: "self" | "platform";
    onPageChange: (page: number) => void;
    loading: boolean;
}) {
    return (
        <ProCard
            className={scope === "platform" ? "quota-detail-block" : "token-usage-detail-panel"}
        >
            <Tabs
                items={[
                    {
                        key: "models",
                        label: "按模型统计",
                        children: <GroupTable dimension="模型" rows={report.models} />,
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
                                              const suffix = user.label.lastIndexOf(" · ");
                                              return {
                                                  ...user,
                                                  label:
                                                      suffix < 0
                                                          ? user.label
                                                          : user.label.slice(0, suffix),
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
                            <UsageDetails
                                report={report}
                                onPageChange={onPageChange}
                                loading={loading}
                            />
                        ),
                    },
                ]}
            />
        </ProCard>
    );
}
