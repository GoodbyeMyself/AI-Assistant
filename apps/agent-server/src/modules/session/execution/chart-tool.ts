/** 平台 chart 工具：仅基于本轮 Run 内已验签的 MCP 查询 Evidence 生成 ECharts 视图 artifact。 */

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

/** 依赖 LangChain 注入的 ToolRuntime；不共享跨 Run 的结果缓存。 */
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

                // 在当前 Run 的消息历史中定位与 sourceReferenceId 匹配的 MCP 查询回执。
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
            description: `使用本次运行中已完成且已批准的 MCP 查询结果，在对话中展示图表。
选择 bar、line、pie 或 donut；sourceReferenceId 使用查询引用标记中的准确引用 ID，不含括号。
rowsPath 指向真实对象数组，并指定 categoryField 和 aggregation。
分类计数使用 aggregation=count、valueFields=[]，由服务端统计返回行数，不把标识字段当数量。
绘制已有数值时使用 aggregation=none，并选择真实数值字段 valueFields。
必须等待查询完成，不传入或编造数据值，不传任意 ECharts 配置、代码或 URL。
后续轮次要求改变图表类型时，应按当前权限重新查询。
此工具只负责展示，不查询业务数据，也不授予权限。`,
            schema: chartRequestSchema,
            responseFormat: "content_and_artifact",
        },
    );
}
