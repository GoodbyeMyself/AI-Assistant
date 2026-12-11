/** 用量时间趋势及响应式柱宽。 */
import { useEffect, useRef, useState } from "react";
import { ProCard } from "@ant-design/pro-components";
import { Empty, Space } from "antd";
import type { TokenUsageGroup, TokenUsageReport } from "@assistant/contracts";
import { number } from "./usage-format.js";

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

/** 渲染当前报表的时间趋势。 */
export function UsageTrend({
    report,
    scope,
}: {
    report: TokenUsageReport;
    scope: "self" | "platform";
}) {
    return (
        <ProCard
            className={scope === "platform" ? "quota-trend-block" : "token-usage-trend-panel"}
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
    );
}
