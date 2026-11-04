/** 会话运行、历史恢复与持久化；本文件实现 chart-tool.ts。 */

import {
    assistantViewSchema,
    assertSensitiveInputSafe,
    chartRequestSchema,
    CHART_TOOL_NAME,
    CHART_VIEW_ARTIFACT,
    extractChartData,
} from "@assistant/contracts";
import { evidenceSchema } from "@assistant/evidence";
import { digestMcpResult, MCP_QUERY_EVIDENCE_ARTIFACT } from "@assistant/mcp-client-runtime";
import { ToolMessage } from "@langchain/core/messages";
import { tool, type ToolRuntime } from "@langchain/core/tools";
import { randomUUID } from "node:crypto";

/** Uses official injected ToolRuntime state/context; there is no shared result cache. */
export function createChartTool() {
    return tool(
        (input, runtime: ToolRuntime) => {
            const state = runtime.state as { messages?: unknown[] } | undefined;
            const context = runtime.context as { runId?: string } | undefined;
            if (!context?.runId || !Array.isArray(state?.messages))
                return [{ status: "error", message: "缺少当前运行上下文，无法绘图。" }, undefined];
            try {
                const request = chartRequestSchema.parse(input);
                assertSensitiveInputSafe(request);
                for (const message of state.messages) {
                    if (!ToolMessage.isInstance(message) || message.status === "error") continue;
                    const artifact = message.artifact as Record<string, unknown> | undefined;
                    const receipt = artifact?.[MCP_QUERY_EVIDENCE_ARTIFACT] as
                        | { runId?: string; evidence?: unknown }
                        | undefined;
                    if (receipt?.runId !== context.runId) continue;
                    const parsed = evidenceSchema.safeParse(receipt.evidence);
                    if (
                        !parsed.success ||
                        parsed.data.referenceId !== request.sourceReferenceId ||
                        !parsed.data.query
                    )
                        continue;
                    // The factory's final line is exactly JSON.stringify(protected structuredContent).
                    // Verify its digest against the trusted receipt; never parse model-written JSON as a source.
                    if (typeof message.content !== "string") continue;
                    const result: unknown = JSON.parse(message.content.split("\n").at(-1) ?? "");
                    if (digestMcpResult(result) !== parsed.data.query.resultDigest) continue;
                    const data = extractChartData(request, result, parsed.data.collectedAt);
                    const view = assistantViewSchema.parse({
                        viewId: randomUUID(),
                        schemaVersion: "1",
                        viewType: "chart.echarts",
                        title: request.title,
                        data,
                        evidenceIds: [request.sourceReferenceId],
                    });
                    assertSensitiveInputSafe(view);
                    return [
                        {
                            status: "success",
                            message:
                                "图表已生成。请说明统计范围、单位和数据局限，并引用来源；不要声称覆盖未查询的分页。",
                            viewId: view.viewId,
                        },
                        { [CHART_VIEW_ARTIFACT]: { runId: context.runId, view } },
                    ];
                }
                return [
                    {
                        status: "error",
                        message:
                            "请先完成本轮已批准的 MCP 查询，再使用其真实引用生成图表；历史引用不能直接复用。",
                    },
                    undefined,
                ];
            } catch {
                return [
                    {
                        status: "error",
                        message:
                            "图表参数或字段不匹配。分类计数使用 aggregation=count、valueFields=[]；直接绘制数值使用 aggregation=none 和真实数字字段。请检查真实数组路径和分类字段；最多 500 行、6 个系列，饼图/环形图只支持一个非负且非全零的完整系列。禁止伪造值或把缺失值当零。",
                    },
                    undefined,
                ];
            }
        },
        {
            name: CHART_TOOL_NAME,
            description:
                "Render a chart in the conversation from a completed approved MCP query in this run. Choose bar/line/pie/donut, the exact sourceReferenceId from its citation marker (without brackets), rowsPath to its actual object array, categoryField and aggregation. For counts by category, set aggregation=count and valueFields=[]; the server counts returned rows. Never plot identifiers as counts. For existing numeric measurements, set aggregation=none and select valueFields. Never supply or invent values. Await the query before calling. No arbitrary ECharts option/code/URL. For a chart type change in a later turn, query again under current authorization. This presentation tool neither queries business data nor grants permission.",
            schema: chartRequestSchema,
            responseFormat: "content_and_artifact",
        },
    );
}
