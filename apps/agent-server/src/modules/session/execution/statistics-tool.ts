/** 仅对当前 Run 已授权且脱敏的 MCP 查询结果计算有限统计。 */

import { assertSensitiveInputSafe } from "@assistant/contracts";
import { tool, type ToolRuntime } from "@langchain/core/tools";
import { z } from "zod";
import { readQueryResult } from "./query-result.js";

export const STATISTICS_TOOL_NAME = "platform_compute_statistics";
export const COUNT_PUBLICATION_ARTIFACT = "com.deep-agents.platform/count-publication";

const field = z.string().min(1).max(160);
const requestSchema = z.strictObject({
    sourceReferenceId: z.string().regex(/^mcp_[a-f0-9-]{36}$/),
    rowsPath: z.array(field).max(12),
    operation: z.enum(["count", "sum", "avg", "min", "max", "distinct"]),
    valueField: field.optional(),
    groupBy: field.optional(),
});

type Request = z.infer<typeof requestSchema>;
type Scalar = string | number | boolean;

/** 只读自有字段，避免路径沿原型链取值。 */
function ownValue(value: unknown, key: string): unknown {
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) {
        throw new Error("Missing field.");
    }
    return (value as Record<string, unknown>)[key];
}

/** 检查统计和分组使用的数值是否可安全表示。 */
function isSafeNumber(value: unknown): value is number {
    return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        (!Number.isInteger(value) || Number.isSafeInteger(value))
    );
}

/** 分组键与去重值保留原始类型，不做隐式转换。 */
function scalar(value: unknown): Scalar {
    if (typeof value === "string" || typeof value === "boolean" || isSafeNumber(value)) {
        return value;
    }
    throw new Error("Invalid scalar.");
}

/** 计算单组的统计值。 */
function aggregate(operation: Request["operation"], values: unknown[]) {
    if (operation === "count") return values.length;
    if (operation === "distinct") return new Set(values.map(scalar)).size;
    if (values.length === 0 || !values.every(isSafeNumber)) throw new Error("Invalid numbers.");
    if (operation === "min") return Math.min(...values);
    if (operation === "max") return Math.max(...values);

    const total = values.reduce((sum, value) => {
        const next = sum + value;
        if (!isSafeNumber(next)) throw new Error("Unsafe sum.");
        return next;
    }, 0);
    return operation === "avg" ? total / values.length : total;
}

/** 生成可复算的派生结果，只包含已返回的行。 */
export function deriveStatistics(input: unknown, result: unknown) {
    const request = requestSchema.parse(input);
    const { rowsPath, operation, valueField, groupBy } = request;
    if ((operation === "count") !== (valueField === undefined)) {
        throw new Error("Invalid field selection.");
    }
    const rows = rowsPath.reduce<unknown>(ownValue, result);
    if (!Array.isArray(rows) || rows.length > 500) throw new Error("Invalid row range.");
    if (rows.length === 0 && operation !== "count" && operation !== "distinct") {
        throw new Error("Empty numeric range.");
    }

    const groups = new Map<Scalar | null, unknown[]>();
    if (groupBy === undefined) groups.set(null, []);
    for (const row of rows as unknown[]) {
        if (typeof row !== "object" || row === null || Array.isArray(row)) {
            throw new Error("Invalid row.");
        }
        const key = groupBy === undefined ? null : scalar(ownValue(row, groupBy));
        const values = groups.get(key) ?? [];
        values.push(valueField === undefined ? null : ownValue(row, valueField));
        groups.set(key, values);
        if (groups.size > 50) throw new Error("Too many groups.");
    }

    return {
        kind: "derived_statistics",
        scope: "returned_rows_only",
        precision: "binary64",
        rowCount: rows.length,
        request,
        groups: Array.from(groups, ([group, values]) => ({
            group,
            rowCount: values.length,
            value: aggregate(operation, values),
        })),
    };
}

/** 注册统计工具，仅信任服务端注入的 Run 上下文与查询回执。 */
export function createStatisticsTool() {
    return tool(
        (input, runtime: ToolRuntime) => {
            const context = runtime.context as { runId?: string } | undefined;
            const state = runtime.state as { messages?: unknown[] } | undefined;
            // 请求发布时，即使计算失败也交由服务端生成最终说明。
            const publication =
                input.publishCount && context?.runId
                    ? { runId: context.runId, referenceId: input.sourceReferenceId }
                    : undefined;
            const artifact = publication
                ? { [COUNT_PUBLICATION_ARTIFACT]: publication }
                : undefined;
            try {
                assertSensitiveInputSafe(input);
                if (publication && (input.operation !== "count" || input.groupBy !== undefined))
                    throw new Error("Publication requires an ungrouped count.");
                const source =
                    context?.runId && Array.isArray(state?.messages)
                        ? readQueryResult(state.messages, context.runId, input.sourceReferenceId)
                        : undefined;
                if (!source) {
                    return [
                        {
                            status: "error",
                            message: "请先完成本轮已批准的 MCP 查询并使用其引用。",
                        },
                        artifact,
                    ];
                }
                const { publishCount: _publishCount, ...request } = input;
                const statistics = deriveStatistics(request, source.result);
                assertSensitiveInputSafe(statistics);
                return [
                    {
                        status: "success",
                        statistics,
                        message: "这是已返回行的派生统计。回答时说明范围并引用原始查询来源。",
                    },
                    publication
                        ? {
                              [COUNT_PUBLICATION_ARTIFACT]: {
                                  ...publication,
                                  count: statistics.rowCount,
                              },
                          }
                        : undefined,
                ];
            } catch {
                return [
                    {
                        status: "error",
                        message: "统计失败。请检查数组路径、字段类型及范围。最多 500 行、50 组。",
                    },
                    artifact,
                ];
            }
        },
        {
            name: STATISTICS_TOOL_NAME,
            description:
                "基于当前 Run 的 MCP 查询引用统计已返回的对象数组。rowsPath 为真实数组路径，根数组用 []。count 统计行数且省略 valueField，其余操作须指定字段。distinct 返回不同值的数量。groupBy 可选。当用户仅要求一个查询范围内的返回记录数量时，使用无分组 count 并设置 publishCount=true，由服务端发布数量与引用。其余统计结果应引用原查询并说明仅覆盖已返回行。",
            schema: requestSchema.extend({ publishCount: z.boolean().optional() }),
            responseFormat: "content_and_artifact",
        },
    );
}
