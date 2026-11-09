/** 用量汇总指标和输入输出构成。 */
import type { ReactNode } from "react";
import {
    InfoCircleOutlined,
    ArrowDownOutlined,
    ArrowUpOutlined,
    ThunderboltOutlined,
    ApiOutlined,
    QuestionCircleOutlined,
} from "@ant-design/icons";
import { ProCard } from "@ant-design/pro-components";
import { Button, Col, Row, Space, Statistic, Tooltip } from "antd";
import type { TokenUsageReport } from "@assistant/contracts";
import { number } from "./usage-format.js";

const metricIcons: Record<string, ReactNode> = {
    "输入 Token": <ArrowDownOutlined />,
    "输出 Token": <ArrowUpOutlined />,
    "缓存命中 Token": <ThunderboltOutlined />,
    模型调用次数: <ApiOutlined />,
    用量未知调用: <QuestionCircleOutlined />,
};

/** 渲染当前报表的汇总指标。 */
export function UsageSummary({
    report,
    scope,
}: {
    report: TokenUsageReport;
    scope: "self" | "platform";
}) {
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
        <Row gutter={[16, 16]}>
            {(scope === "platform"
                ? cards.filter((card) =>
                      ["已知 Token 总量", "模型调用次数", "用量未知调用"].includes(card.label),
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
                        {scope !== "platform" && metricIcons[card.label] && (
                            <span className="token-usage-metric-icon" aria-hidden="true">
                                {metricIcons[card.label]}
                            </span>
                        )}
                        <Statistic
                            title={
                                <Space size={6}>
                                    {scope === "platform" && metricIcons[card.label] && (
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
                                            trigger={["hover", "focus", "click"]}
                                            title={`${totals?.unknownCalls ?? 0} 次调用用量未知，统计仅包含已报告部分。未知用量不代表免费。`}
                                        >
                                            <Button
                                                type="text"
                                                size="small"
                                                icon={<InfoCircleOutlined />}
                                                aria-label="未知用量说明"
                                            />
                                        </Tooltip>
                                    )}
                                </Space>
                            }
                            value={card.value ?? "—"}
                        />
                        {scope !== "platform" && (
                            <div className="token-usage-caption">{card.description}</div>
                        )}
                        {scope !== "platform" && card.label === "已知 Token 总量" && (
                            <div
                                className="token-usage-total-breakdown"
                                aria-label="已知用量输入输出构成"
                            >
                                <div className="token-usage-total-legend">
                                    <span>
                                        <i className="token-usage-dot token-usage-dot-input" />
                                        输入 <strong>{number(totals?.inputTokens)}</strong>
                                    </span>
                                    <span>
                                        <i className="token-usage-dot token-usage-dot-output" />
                                        输出 <strong>{number(totals?.outputTokens)}</strong>
                                    </span>
                                </div>
                                <div
                                    className="token-usage-total-bar"
                                    aria-hidden="true"
                                    style={{
                                        background:
                                            (totals?.totalTokens ?? 0) > 0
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
                                <p>输入与输出构成 · 缓存命中包含在输入内</p>
                            </div>
                        )}
                    </ProCard>
                </Col>
            ))}
        </Row>
    );
}
