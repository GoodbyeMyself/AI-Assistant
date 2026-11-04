/** 图表选项模块，负责 view/charts 下的实现。 */

import type { ChartData } from "@assistant/contracts";
import type { BarSeriesOption, EChartsOption, LineSeriesOption, PieSeriesOption } from "echarts";

/** Build options from validated data. Never spread model input into ECharts options. */
export function buildChartOption(
    data: ChartData,
    colors: { text: string; border: string; primary: string },
): EChartsOption {
    const circular = data.chartType === "pie" || data.chartType === "donut";
    const showLegend = circular || data.series.length > 1;
    const series: Array<BarSeriesOption | LineSeriesOption | PieSeriesOption> = circular
        ? [
              {
                  type: "pie",
                  name: data.series[0]?.name ?? "",
                  radius: data.chartType === "donut" ? ["42%", "68%"] : "68%",
                  center: ["50%", "46%"],
                  stillShowZeroSum: false,
                  label: { show: data.showLabels, color: colors.text },
                  data: (data.series[0]?.values ?? []).map((value, index) => {
                      if (value === null)
                          throw new Error("Circular charts cannot display missing values.");
                      return { name: data.categories[index] ?? "", value };
                  }),
              },
          ]
        : data.series.map((item): BarSeriesOption | LineSeriesOption => {
              const common = {
                  name: item.name,
                  data: item.values,
                  ...(data.stacked ? { stack: "total" } : {}),
              };
              if (data.chartType === "bar") {
                  return {
                      ...common,
                      type: "bar",
                      barMaxWidth: 40,
                      barCategoryGap: "40%",
                      label: {
                          show: data.showLabels,
                          color: colors.text,
                          position: data.stacked ? "inside" : "outside",
                          distance: 8,
                      },
                  };
              }
              return {
                  ...common,
                  type: "line",
                  label: { show: data.showLabels, color: colors.text },
                  connectNulls: false,
                  smooth: false,
                  symbolSize: 6,
              };
          });
    return {
        animation: false,
        color: [colors.primary, "#36a3a8", "#eea43a", "#9b79d0", "#d96d7c", "#657c95"],
        textStyle: { color: colors.text },
        tooltip: { trigger: circular ? "item" : "axis", renderMode: "richText", confine: true },
        legend: { show: showLegend, type: "scroll", bottom: 0, textStyle: { color: colors.text } },
        ...(!circular
            ? {
                  grid: {
                      top: 44,
                      left: 16,
                      right: 24,
                      bottom: showLegend ? 60 : 28,
                      containLabel: true,
                  },
                  xAxis: {
                      type: "category" as const,
                      data: data.categories,
                      axisLabel: { color: colors.text, hideOverlap: true },
                  },
                  yAxis: {
                      type: "value" as const,
                      name: data.unit ?? "",
                      ...(data.aggregation === "count" ? { minInterval: 1 } : {}),
                      axisLabel: { color: colors.text },
                      splitLine: { lineStyle: { color: colors.border } },
                  },
              }
            : {}),
        series,
    };
}
