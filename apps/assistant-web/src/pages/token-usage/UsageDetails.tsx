/** 单次模型调用表格及服务端分页。 */
import { Space, Tag, Typography } from "antd";
import type { TokenUsageCall, TokenUsageReport } from "@assistant/contracts";
import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { PAGE_SIZE } from "../../config/pagination.js";
import { number } from "./usage-format.js";

/** 统一按上海时区格式化 API 返回的 ISO 时间。 */
const time = (value: string) =>
    new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });

const outcome = {
    running: "执行中",
    succeeded: "成功",
    failed: "失败",
    cancelled: "取消",
    unknown: "结果未知",
};

/** 渲染当前报表的调用明细。 */
export function UsageDetails({
    report,
    onPageChange,
    loading,
}: {
    report: TokenUsageReport;
    onPageChange: (page: number) => void;
    loading: boolean;
}) {
    return (
        <Table<TokenUsageCall>
            loading={loading}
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
                disabled: loading,

                showTotal: (total) => `共 ${total} 次模型调用`,
                onChange: onPageChange,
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
                            <Typography.Text type="secondary">{r.modelVersion}</Typography.Text>
                        </Space>
                    ),
                    width: 240,
                },
                {
                    title: "来源",
                    render: (_, r) =>
                        r.source === "memory"
                            ? "记忆整理"
                            : r.source === "connection-test"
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
                    render: (v: number | undefined) => (v === undefined ? "未返回" : number(v)),
                    align: "right",
                },
                {
                    title: "推理 Token",
                    dataIndex: "reasoningTokens",
                    render: (v: number | undefined) => (v === undefined ? "未返回" : number(v)),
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
                                <div className="token-usage-reference" key={label}>
                                    <span className="token-usage-reference-label">{label}</span>
                                    <Typography.Text
                                        className="token-usage-reference-id"
                                        title={id ?? "—"}
                                        copyable={
                                            id
                                                ? {
                                                      text: id,
                                                      tooltips: ["复制完整标识", "已复制"],
                                                  }
                                                : false
                                        }
                                    >
                                        {id ? `${id.slice(0, 8)}…${id.slice(-6)}` : "—"}
                                    </Typography.Text>
                                </div>
                            ))}
                        </div>
                    ),
                    width: 270,
                },
            ]}
        />
    );
}
