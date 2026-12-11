/**
 * 平台图表 Tool 请求与 view.created 载荷：从 MCP 查询结果确定性抽取序列数据。
 *
 * chartRequestSchema 约束模型可选字段；chartDataSchema 在服务端/MCP 填充后供 UI 渲染。
 */
import { z } from "zod";

/** 图表标题、系列名等短文本；trim 后长度 1–160。 */
const text = z.string().trim().min(1).max(160);

/** 结果对象上的属性路径段；禁止原型链污染常用键名。 */
const field = text.refine((value) => !["__proto__", "prototype", "constructor"].includes(value));

/** 平台内置图表 Tool 名称，与 MCP/agent 注册名一致。 */
export const CHART_TOOL_NAME = "platform_present_chart";

/** view.created 关联的 artifact 类型标识，供 UI 选择渲染器。 */
export const CHART_VIEW_ARTIFACT = "com.deep-agents.platform/chart-view";

/** 仅描述展示映射，不允许可执行 ECharts option、业务字段名以外的 URL 或任意模型值。 */
export const chartRequestSchema = z
    .object({
        sourceReferenceId: z.string().regex(/^mcp_[a-f0-9-]{36}$/),
        chartType: z.enum(["bar", "line", "pie", "donut"]),
        title: text,
        rowsPath: z
            .array(field)
            .max(12)
            .describe("Own-property path to the result's row array; [] for a root array."),
        categoryField: field,
        aggregation: z
            .enum(["none", "count"])
            .default("none")
            .describe(
                "Use count to count returned records by category, not a numeric identifier. none plots existing numeric measurements.",
            ),
        valueFields: z
            .array(field)
            .max(6)
            .default([])
            .describe("Empty for count; 1–6 existing numeric fields for none."),
        unit: text.optional(),
        showLabels: z.boolean().default(false),
        stacked: z.boolean().default(false),
    })
    .strict();

export type ChartRequest = z.infer<typeof chartRequestSchema>;

/**
 * UI 可渲染的序列数据：类别轴与各 series 等长，pie/donut 另有非负与单 series 约束。
 */
export const chartDataSchema = z
    .object({
        chartType: z.enum(["bar", "line", "pie", "donut"]),
        categories: z.array(z.string().max(160)).min(1).max(500),
        series: z
            .array(
                z
                    .object({
                        name: text,
                        values: z.array(z.number().finite().nullable()).min(1).max(500),
                    })
                    .strict(),
            )
            .min(1)
            .max(6),
        unit: text.optional(),
        showLabels: z.boolean(),
        stacked: z.boolean(),
        collectedAt: z.iso.datetime({ offset: true }),
        aggregation: z.enum(["none", "count"]),
    })
    .strict()
    .superRefine((data, ctx) => {
        const circular = data.chartType === "pie" || data.chartType === "donut";

        if (data.series.some((series) => series.values.length !== data.categories.length))
            ctx.addIssue({ code: "custom", message: "Series and categories must align." });

        if (new Set(data.series.map((series) => series.name)).size !== data.series.length)
            ctx.addIssue({ code: "custom", message: "Duplicate series." });

        // 饼图/环图仅支持单系列、非堆叠，且不能含 null/负数，总和须大于零。
        if (
            circular &&
            (data.series.length !== 1 ||
                data.stacked ||
                data.series.some((series) =>
                    series.values.some((value) => value === null || value < 0),
                ) ||
                !data.series.some((series) =>
                    series.values.some((value) => value !== null && value > 0),
                ))
        )
            ctx.addIssue({
                code: "custom",
                message:
                    "Pie/donut requires one nonnegative series with a positive total and no missing values.",
            });
    });

export type ChartData = z.infer<typeof chartDataSchema>;

/**
 * 按 rowsPath 定位行数组并映射为 ChartData；失败抛错，不静默截断或类型强转。
 *
 * aggregation=count 时按 categoryField 聚合计数；none 时按 valueFields 逐行取有限数字或 null。
 */
export function extractChartData(
    request: ChartRequest,
    result: unknown,
    collectedAt: string,
): ChartData {
    let rows: unknown = result;

    // 沿 rowsPath 逐步下钻；仅允许自有属性，避免原型链上的意外字段。
    for (const key of request.rowsPath) {
        if (typeof rows !== "object" || rows === null || !Object.hasOwn(rows, key))
            throw new Error("图表数据路径不存在，请选择查询结果中的真实数组字段。");
        rows = (rows as Record<string, unknown>)[key];
    }

    if (!Array.isArray(rows) || rows.length === 0 || rows.length > 500)
        throw new Error("图表需要 1–500 行数据，请先使用查询工具获取适当范围的汇总结果。");

    const records = rows.map((row: unknown) => {
        if (typeof row !== "object" || row === null || Array.isArray(row))
            throw new Error("图表需要对象数组。");
        return row as Record<string, unknown>;
    });

    // 分类轴：每行取 categoryField，仅接受 string/number 再转为字符串标签。
    const categories = records.map((row) => {
        const value = Object.hasOwn(row, request.categoryField)
            ? row[request.categoryField]
            : undefined;
        if (typeof value !== "string" && typeof value !== "number")
            throw new Error("分类字段缺失或类型不支持。");
        return String(value);
    });

    if (request.aggregation === "count" && request.valueFields.length !== 0)
        throw new Error("分类计数不能使用数值字段，请留空 valueFields。");
    if (request.aggregation === "none" && request.valueFields.length === 0)
        throw new Error("直接绘图需要至少一个数值字段。");

    const counts = new Map<string, number>();
    if (request.aggregation === "count") {
        for (const category of categories) counts.set(category, (counts.get(category) ?? 0) + 1);
    }

    return chartDataSchema.parse({
        chartType: request.chartType,
        aggregation: request.aggregation,
        categories: request.aggregation === "count" ? [...counts.keys()] : categories,
        series:
            request.aggregation === "count"
                ? [{ name: "记录数", values: [...counts.values()] }]
                : request.valueFields.map((name) => ({
                      name,
                      values: records.map((row) => {
                          const value = Object.hasOwn(row, name) ? row[name] : undefined;

                          // 缺失不得默认为 0；仅允许有限 number 或显式 null。
                          if (
                              value !== null &&
                              (typeof value !== "number" || !Number.isFinite(value))
                          )
                              throw new Error(
                                  "数值字段必须为有限数字或显式 null；不能把缺失值当成零。",
                              );
                          return value;
                      }),
                  })),
        ...(request.unit === undefined ? {} : { unit: request.unit }),
        showLabels: request.showLabels,
        stacked: request.stacked,
        collectedAt,
    });
}
