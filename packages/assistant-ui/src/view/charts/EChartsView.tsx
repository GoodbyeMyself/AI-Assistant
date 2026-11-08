/** 结构化 chart.echarts View 的 Canvas 渲染与无障碍表格回退。 */

import { Typography, Card, theme } from "antd";
import { useEffect, useRef, useState } from "react";
import type { EChartsType } from "echarts/core";

import type { ChartData } from "@assistant/contracts";
import { buildChartOption } from "./chart-option.js";

export function EChartsView({ title, data }: { title: string; data: ChartData }) {
    const element = useRef<HTMLDivElement>(null);
    const [failed, setFailed] = useState(false);
    const { token } = theme.useToken();
    useEffect(() => {
        const container = element.current;
        if (!container) return;
        let disposed = false;
        let chart: EChartsType | undefined;
        let observer: ResizeObserver | undefined;
        setFailed(false);

        // 动态加载 echarts 核心，失败时保留表格回退而不阻塞整页。
        void import("./echarts-engine.js")
            .then(({ init }) => {
                if (disposed) return;
                chart = init(container, undefined, { renderer: "canvas" });
                chart.setOption(
                    buildChartOption(data, {
                        text: token.colorText,
                        border: token.colorBorderSecondary,
                        primary: token.colorPrimary,
                    }),
                    { notMerge: true },
                );
                observer = new ResizeObserver(() => chart?.resize());
                observer.observe(container);
            })
            .catch(() => {
                observer?.disconnect();
                chart?.dispose();
                if (!disposed) setFailed(true);
            });
        return () => {
            disposed = true;
            observer?.disconnect();
            chart?.dispose();
        };
    }, [data, token.colorText, token.colorBorderSecondary, token.colorPrimary]);

    return (
        <Card size="small" title={title} className="assistant-view-card assistant-echarts">
            {failed && (
                <Typography.Text type="secondary">图表加载失败，可查看下方数据</Typography.Text>
            )}
            <div
                ref={element}
                className="assistant-echarts__plot"
                role="img"
                aria-label={`${title}，${data.categories.length} 个分类，${data.series.length} 个系列`}
            />
            <small>
                仅展示本次查询返回的数据
                {data.aggregation === "count" ? " · 按分类统计返回记录条数" : ""}
                {data.unit ? ` · 单位：${data.unit}` : ""}
                {` · 获取时间：${new Date(data.collectedAt).toLocaleString()}`}
            </small>
            <details className="assistant-echarts__details">
                <summary>查看图表数据</summary>
                <div className="assistant-echarts__table-scroll">
                    <table>
                        <caption>
                            {title}
                            {data.unit ? `（${data.unit}）` : ""}
                        </caption>
                        <thead>
                            <tr>
                                <th scope="col">分类</th>
                                {data.series.map((series) => (
                                    <th key={series.name} scope="col">
                                        {series.name}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {data.categories.map((category, index) => (
                                <tr key={index}>
                                    <th scope="row">{category}</th>
                                    {data.series.map((series) => (
                                        <td key={series.name}>{series.values[index] ?? "缺失"}</td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </details>
        </Card>
    );
}
