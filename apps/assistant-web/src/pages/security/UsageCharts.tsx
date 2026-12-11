/** 额度概览页的 SVG 趋势与环形图组件。 */

import { useId } from "react";
import { Empty, Tooltip } from "antd";
import type { SecurityStatus, TokenUsageGroup } from "@assistant/contracts";

/** 格式化额度数值。 */
export const formatQuotaNumber = (value: number) => value.toLocaleString("zh-CN");

/** Y 轴刻度压缩为 k/m，避免长数字挤占绘图区。 */
const axisNumber = (value: number) =>
    value >= 1_000_000
        ? `${Number((value / 1_000_000).toFixed(1))}m`
        : value >= 1000
          ? `${Number((value / 1000).toFixed(1))}k`
          : String(Math.round(value));

/** 折线图：按日展示输入/输出 Token，无调用时显示 Empty。 */
export function UsageTrend({ rows }: { rows: TokenUsageGroup[] }) {
    const id = useId().replaceAll(":", "");
    const width = 720,
        height = 200,
        left = 46,
        right = 14,
        top = 20,
        bottom = 32;
    const plotWidth = width - left - right,
        plotHeight = height - top - bottom;
    const max = Math.max(4, ...rows.flatMap((r) => [r.inputTokens, r.outputTokens]));

    const x = (i: number) =>
        left + (rows.length === 1 ? plotWidth / 2 : (i / (rows.length - 1)) * plotWidth);

    const y = (value: number) => top + plotHeight * (1 - value / max);
    const baseline = height - bottom;

    /** 将各点连成折线路径。 */
    const path = (key: "inputTokens" | "outputTokens") =>
        rows.map((r, i) => `${i ? "L" : "M"}${x(i)},${y(r[key])}`).join(" ");
    if (!rows.some((r) => r.calls > 0))
        return (
            <div className="quota-chart-empty">
                <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="这个时间段还没有模型调用记录"
                />
            </div>
        );
    const step = Math.max(1, Math.ceil(rows.length / 6));
    return (
        <div className="quota-trend-chart">
            <svg
                viewBox={`0 0 ${width} ${height}`}
                role="img"
                aria-label="每日输入与输出 Token 趋势。下方提供可展开的数据表。"
            >
                <defs>
                    <linearGradient id={`${id}-input`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--quota-chart-input)" stopOpacity="0.28" />
                        <stop
                            offset="100%"
                            stopColor="var(--quota-chart-input)"
                            stopOpacity="0.02"
                        />
                    </linearGradient>
                    <linearGradient id={`${id}-output`} x1="0" y1="0" x2="0" y2="1">
                        <stop
                            offset="0%"
                            stopColor="var(--quota-chart-output)"
                            stopOpacity="0.18"
                        />
                        <stop
                            offset="100%"
                            stopColor="var(--quota-chart-output)"
                            stopOpacity="0.01"
                        />
                    </linearGradient>
                </defs>
                {[0, 1, 2, 3, 4].map((n) => (
                    <g key={n}>
                        <line
                            x1={left}
                            x2={width - right}
                            y1={top + (n * plotHeight) / 4}
                            y2={top + (n * plotHeight) / 4}
                            className="quota-chart-gridline"
                        />
                        <text
                            x={left - 12}
                            y={top + (n * plotHeight) / 4 + 4}
                            textAnchor="end"
                            className="quota-chart-axis"
                        >
                            {axisNumber(max * (1 - n / 4))}
                        </text>
                    </g>
                ))}
                {(["inputTokens", "outputTokens"] as const).map((key) => (
                    <g key={key}>
                        <path
                            d={`${path(key)} L${x(rows.length - 1)},${baseline} L${x(0)},${baseline} Z`}
                            fill={`url(#${id}-${key === "inputTokens" ? "input" : "output"})`}
                        />
                        <path
                            d={path(key)}
                            fill="none"
                            stroke={`var(--quota-chart-${key === "inputTokens" ? "input" : "output"})`}
                            strokeWidth="2.5"
                            strokeLinejoin="round"
                            strokeLinecap="round"
                        />
                    </g>
                ))}
                {rows.map((row, i) => (
                    <Tooltip
                        key={row.key}
                        trigger={["hover", "focus"]}
                        title={
                            <div className="quota-chart-tooltip">
                                <strong>{row.key}</strong>
                                <span>
                                    输入 Token <b>{formatQuotaNumber(row.inputTokens)}</b>
                                </span>
                                <span>
                                    输出 Token <b>{formatQuotaNumber(row.outputTokens)}</b>
                                </span>
                                <span>
                                    总 Token <b>{formatQuotaNumber(row.totalTokens)}</b>
                                </span>
                                <span>
                                    未知用量调用 <b>{row.unknownCalls}</b>
                                </span>
                            </div>
                        }
                    >
                        <g
                            tabIndex={0}
                            role="group"
                            aria-label={`${row.key}，输入 ${row.inputTokens}，输出 ${row.outputTokens}，未知用量调用 ${row.unknownCalls}`}
                            className="quota-chart-day"
                        >
                            <rect
                                x={Math.max(
                                    left,
                                    x(i) - plotWidth / Math.max(1, rows.length - 1) / 2,
                                )}
                                y={top}
                                width={Math.min(
                                    plotWidth,
                                    plotWidth / Math.max(1, rows.length - 1),
                                )}
                                height={plotHeight}
                                fill="transparent"
                            />
                            <line
                                x1={x(i)}
                                x2={x(i)}
                                y1={top}
                                y2={baseline}
                                className="quota-chart-cursor"
                            />
                            <circle
                                cx={x(i)}
                                cy={y(row.inputTokens)}
                                r="4"
                                fill="var(--quota-chart-input)"
                                className="quota-chart-point"
                            />
                            <circle
                                cx={x(i)}
                                cy={y(row.outputTokens)}
                                r="4"
                                fill="var(--quota-chart-output)"
                                className="quota-chart-point"
                            />
                        </g>
                    </Tooltip>
                ))}
                {rows.map(
                    (row, i) =>
                        (i % step === 0 || i === rows.length - 1) && (
                            <text
                                key={row.key}
                                x={x(i)}
                                y={height - 8}
                                textAnchor="middle"
                                className="quota-chart-axis"
                            >
                                {row.key.slice(5).replace("-", "/")}
                            </text>
                        ),
                )}
            </svg>
            <details className="quota-chart-data">
                <summary>查看每日数据</summary>
                <div>
                    <table>
                        <caption>每日供应商报告用量</caption>
                        <thead>
                            <tr>
                                <th>日期</th>
                                <th>输入 Token</th>
                                <th>输出 Token</th>
                                <th>总 Token</th>
                                <th>未知调用</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => (
                                <tr key={row.key}>
                                    <td>{row.key}</td>
                                    <td>{formatQuotaNumber(row.inputTokens)}</td>
                                    <td>{formatQuotaNumber(row.outputTokens)}</td>
                                    <td>{formatQuotaNumber(row.totalTokens)}</td>
                                    <td>{row.unknownCalls}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </details>
        </div>
    );
}

/** 环形图展示 charged 额度中实际/预留/未知/剩余占比。 */
export function BudgetComposition({ scope }: { scope: SecurityStatus["user"] }) {
    const segments = [
        {
            key: "actual",
            label: "实际 Token",
            value: scope.actualTokens,
            color: "var(--quota-chart-input)",
        },
        {
            key: "reserved",
            label: "在途预留",
            value: scope.reservedTokens,
            color: "var(--quota-chart-output)",
        },
        {
            key: "unknown",
            label: "未知占额",
            value: scope.unknownTokens,
            color: "var(--quota-chart-unknown)",
        },
        {
            key: "remaining",
            label: "剩余额度",
            value: scope.remaining,
            color: "var(--quota-chart-remainder)",
        },
    ];
    const total = segments.reduce((sum, s) => sum + s.value, 0);
    const circumference = 2 * Math.PI * 76;
    let offset = 0;
    const utilization = scope.limit > 0 ? (scope.chargedTokens / scope.limit) * 100 : 0;
    return (
        <>
            <div className="quota-donut">
                <svg
                    viewBox="0 0 208 208"
                    role="img"
                    aria-label={`安全占额 ${formatQuotaNumber(scope.chargedTokens)}，每日额度 ${formatQuotaNumber(scope.limit)}，已占 ${utilization.toFixed(1)}%`}
                >
                    <circle
                        cx="104"
                        cy="104"
                        r="76"
                        fill="none"
                        stroke="var(--quota-chart-remainder)"
                        strokeWidth="22"
                    />
                    {segments.map((segment) => {
                        const length = total > 0 ? (segment.value / total) * circumference : 0;
                        const start = offset;
                        offset += length;
                        return (
                            length > 0 && (
                                <Tooltip
                                    key={segment.key}
                                    title={`${segment.label}：${formatQuotaNumber(segment.value)}`}
                                    trigger={["hover", "focus"]}
                                >
                                    <circle
                                        cx="104"
                                        cy="104"
                                        r="76"
                                        fill="none"
                                        stroke={segment.color}
                                        strokeWidth="22"
                                        strokeDasharray={`${length} ${circumference - length}`}
                                        strokeDashoffset={-start}
                                        transform="rotate(-90 104 104)"
                                        tabIndex={0}
                                        aria-label={`${segment.label} ${segment.value}`}
                                    />
                                </Tooltip>
                            )
                        );
                    })}
                </svg>
                <div className="quota-donut-center">
                    <strong>
                        {utilization.toFixed(1)}
                        <small>%</small>
                    </strong>
                    <span>每日额度已占用</span>
                </div>
            </div>
            {scope.chargedTokens > scope.limit && (
                <p className="quota-over-limit">
                    已超额 {formatQuotaNumber(scope.chargedTokens - scope.limit)}
                </p>
            )}
            <ul className="quota-composition-legend">
                {segments.map((segment) => (
                    <li key={segment.key}>
                        <span>
                            <i style={{ background: segment.color }} />
                            {segment.label}
                        </span>
                        <strong>{formatQuotaNumber(segment.value)}</strong>
                    </li>
                ))}
            </ul>
        </>
    );
}
