/**
 * 受控 ViewModel 联合类型（SSE view.created / AG-UI CUSTOM 投影载荷）。
 *
 * 新增 viewType 必须同步 AssistantViewRenderer 与 ag-ui/projection；
 * evidenceIds 供引用面板关联，chart 视图强制单条 evidence。
 */
import { z } from "zod";

import { hostNavigationActionSchema } from "./host-actions.js";
import { chartDataSchema } from "./charts.js";

/** 各 viewType 共享信封：稳定 viewId、schemaVersion 与可选标题。 */
const viewBaseSchema = z.object({
    viewId: z.string().uuid(),
    schemaVersion: z.literal("1"),
    title: z.string().min(1).optional(),
    evidenceIds: z.array(z.string()),
});

/** 表格单元格与 metric 值允许的标量集合（不含 object/array）。 */
const scalarSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/**
 * UI 白名单渲染协议。插件和模型不能通过该协议注入任意 HTML、脚本或组件。
 */
export const assistantViewSchema = z.discriminatedUnion("viewType", [
    // ECharts 图表：data 由 chartDataSchema 约束，须绑定唯一 evidence 来源。
    viewBaseSchema.extend({
        viewType: z.literal("chart.echarts"),
        title: z.string().min(1).max(160),
        data: chartDataSchema,
        evidenceIds: z.array(z.string()).length(1),
    }),
    // 纯文本块：content 经 SafeContent 渲染，非 HTML 注入通道。
    viewBaseSchema.extend({
        viewType: z.literal("text"),
        data: z.object({ content: z.string() }),
    }),
    // 单指标卡片：可选 trend 仅作展示语义，不参与计算。
    viewBaseSchema.extend({
        viewType: z.literal("metric"),
        data: z.object({
            label: z.string(),
            value: scalarSchema,
            unit: z.string().optional(),
            trend: z.enum(["up", "down", "flat"]).optional(),
        }),
    }),
    // 行列表：列定义与行 record 键对齐，单元格仅为标量。
    viewBaseSchema.extend({
        viewType: z.literal("table"),
        data: z.object({
            columns: z.array(z.object({ key: z.string(), label: z.string() })),
            rows: z.array(z.record(z.string(), scalarSchema)),
        }),
    }),
    viewBaseSchema.extend({
        viewType: z.literal("memory.history"),
        data: z.object({ messageIds: z.array(z.string().uuid()).max(20) }),
    }),
    // 引用列表：referenceId 不透明，标题可选。
    viewBaseSchema.extend({
        viewType: z.literal("references"),
        data: z.object({
            items: z.array(z.object({ referenceId: z.string(), title: z.string().optional() })),
        }),
    }),
    // 宿主导航：data 复用 hostNavigationActionSchema，不含 URL。
    viewBaseSchema.extend({
        viewType: z.literal("action.navigate"),
        data: hostNavigationActionSchema,
    }),
]);

export type AssistantView = z.infer<typeof assistantViewSchema>;
