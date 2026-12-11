/** 对当前执行中已批准的 MCP 读取去重；只记录摘要，不缓存业务数据或重放写操作。 */

import { createHash } from "node:crypto";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import type { StructuredToolInterface } from "@langchain/core/tools";
import {
    createMiddleware,
    MiddlewareError,
    ToolInvocationError,
    type AgentMiddleware,
} from "langchain";
import { z } from "zod";
import { assertSensitiveInputSafe } from "@assistant/contracts";

import { runContextSchema } from "../context/run-context.js";

export const MCP_READ_GUARD_ARTIFACT = "com.deep-agents.platform/read-guard";
const OBSERVATION_KEY = "platform_mcp_read_observation";
const QUERY_ARTIFACT = "com.deep-agents.platform/query-evidence";
const LOOKBACK = 128;
const ERROR_LIMIT = 3;
const observationSchema = z
    .object({
        scope: z.string().regex(/^[a-f0-9]{64}$/),
        fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
        schemaDigest: z.string().min(1),
        contentDigest: z.string().regex(/^[a-f0-9]{64}$/),
        status: z.enum(["success", "error"]),
        step: z.string().min(1),
        referenceId: z.string().optional(),
    })
    .strict();

export const mcpReadGuardDecisionSchema = z
    .object({
        runId: z.string().uuid(),
        executionContextId: z.string().min(1),
        reason: z.enum(["duplicate_read", "parallel_duplicate_read", "read_error_limit"]),
        count: z.number().int().min(1).max(LOOKBACK),
    })
    .strict();

/** 只对 JSON 值生成稳定摘要，超深、超大或非 JSON 参数放弃去重。 */
function digest(value: unknown): string | undefined {
    let nodes = 0;
    const ancestors = new Set<object>();

    /** 保留数组顺序，按键排序对象；拒绝无法可靠比较的输入。 */
    const normalize = (item: unknown, depth: number): unknown => {
        if (++nodes > 10_000 || depth > 32) throw new Error("Guard input exceeds limits.");
        if (item === null || typeof item === "string" || typeof item === "boolean") return item;
        if (typeof item === "number" && Number.isFinite(item)) return item;
        if (typeof item !== "object" || ancestors.has(item)) throw new Error("Not JSON.");
        ancestors.add(item);
        try {
            if (Array.isArray(item)) return item.map((entry) => normalize(entry, depth + 1));
            if (Object.getPrototypeOf(item) !== Object.prototype) throw new Error("Not JSON.");
            return Object.fromEntries(
                Object.entries(item as Record<string, unknown>)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([key, entry]) => [key, normalize(entry, depth + 1)]),
            );
        } finally {
            ancestors.delete(item);
        }
    };
    try {
        const serialized = JSON.stringify(normalize(value, 0));
        if (Buffer.byteLength(serialized) > 16_384) return undefined;
        return createHash("sha256").update(serialized).digest("hex");
    } catch {
        return undefined;
    }
}

/** 内容摘要用于识别被摘要、裁剪或卸载的工具消息；不保存原结果。 */
function contentDigest(message: ToolMessage): string {
    return createHash("sha256").update(JSON.stringify(message.content)).digest("hex");
}

/** 从本次用户消息和最后一次潜在写操作之后扫描，最多检查固定数量的消息。 */
function currentMessages(messages: readonly BaseMessage[], writes: ReadonlySet<string>) {
    const recent = messages.slice(-LOOKBACK);
    let start = 0;
    for (let index = 0; index < recent.length; index++) {
        const message = recent[index]!;
        if (
            HumanMessage.isInstance(message) ||
            (AIMessage.isInstance(message) &&
                message.tool_calls?.some((call) => writes.has(call.name)))
        )
            start = index + 1;
    }
    return recent.slice(start);
}

/**
 * 创建 MCP 读取守卫中间件：同 Run 内去重相同读取参数，并限制连续参数错误试探。
 * 不拦截写操作；中断、取消、授权失败与业务异常仍按原机制向上传播。
 */
export function createMcpReadGuard(tools: readonly StructuredToolInterface[]): AgentMiddleware {
    const reads = new Map<string, string>();
    const writes = new Set<string>();

    // 按 metadata 建立读取 schema 摘要与写/破坏性工具名集合，供后续窗口扫描使用。
    for (const tool of tools) {
        const metadata =
            "metadata" in tool ? (tool.metadata as Record<string, unknown> | undefined) : undefined;
        if (
            metadata?.["assistantMcpRisk"] === "read" &&
            typeof metadata["assistantMcpSchemaDigest"] === "string"
        )
            reads.set(tool.name, metadata["assistantMcpSchemaDigest"]);
        if (
            metadata?.["assistantMcpRisk"] === "write" ||
            metadata?.["assistantMcpRisk"] === "destructive"
        )
            writes.add(tool.name);
    }
    return createMiddleware({
        name: "McpReadGuard",
        wrapToolCall: async (request, handler) => {
            request.runtime.signal?.throwIfAborted();

            const schemaDigest = reads.get(request.toolCall.name);
            if (schemaDigest) assertSensitiveInputSafe(request.toolCall.args);

            const parsed = runContextSchema.safeParse(request.runtime.context);

            // 非读取工具、上下文不完整或参数无法稳定摘要时，不参与去重逻辑。
            if (!schemaDigest || !parsed.success || !request.toolCall.id) return handler(request);

            const ctx = parsed.data;
            if (!ctx.runId || !ctx.principalId || !ctx.tenantId || !ctx.authorizationRef)
                return handler(request);

            const scope = digest(ctx);
            const fingerprint = digest([
                request.toolCall.name,
                schemaDigest,
                request.toolCall.args,
            ]);

            if (!scope || !fingerprint) return handler(request);
            const messages = currentMessages(request.state.messages, writes);
            const latest = request.state.messages.at(-1);
            const batch = latest && AIMessage.isInstance(latest) ? (latest.tool_calls ?? []) : [];
            // 同批包含写操作时不推断读取先后，避免跨写入复用旧数据。
            if (batch.some((call) => writes.has(call.name))) return handler(request);
            const step = latest?.id ?? batch[0]?.id ?? request.toolCall.id;
            const failures = new Set<string>();
            let previous: z.output<typeof observationSchema> | undefined;
            for (const message of messages) {
                if (!ToolMessage.isInstance(message) || message.name !== request.toolCall.name)
                    continue;
                const observation = observationSchema.safeParse(
                    message.additional_kwargs[OBSERVATION_KEY],
                );
                if (
                    !observation.success ||
                    observation.data.scope !== scope ||
                    observation.data.schemaDigest !== schemaDigest
                )
                    continue;
                const seen = observation.data;
                if (seen.status === "success" && message.status !== "error") {
                    // 已完成的成功调用会终止错误连续性，即使正文随后被官方中间件卸载。
                    failures.clear();
                    if (seen.fingerprint === fingerprint) previous = undefined;
                    if (
                        seen.fingerprint === fingerprint &&
                        seen.contentDigest === contentDigest(message) &&
                        seen.referenceId &&
                        message.text.includes(`[[evidence:${seen.referenceId}]]`)
                    )
                        previous = seen;
                } else if (
                    seen.status === "error" &&
                    message.status === "error" &&
                    seen.contentDigest === contentDigest(message)
                ) {
                    failures.add(seen.step);
                    previous = undefined;
                }
            }
            const earlier = batch.slice(
                0,
                batch.findIndex((call) => call.id === request.toolCall.id),
            );
            const parallel = earlier.some(
                (call) =>
                    call.name === request.toolCall.name &&
                    digest([call.name, schemaDigest, call.args]) === fingerprint,
            );
            const reason =
                failures.size >= ERROR_LIMIT
                    ? "read_error_limit"
                    : previous
                      ? "duplicate_read"
                      : parallel
                        ? "parallel_duplicate_read"
                        : undefined;
            if (reason) {
                const count = reason === "read_error_limit" ? failures.size : 1;
                const content =
                    reason === "read_error_limit"
                        ? "此读取工具本轮已连续多步调用出错，已停止继续试探。请检查工具定义、搜索其他适用工具，或向用户澄清必要输入；不能据此断言业务数据不存在。本次未执行查询。"
                        : reason === "duplicate_read"
                          ? `相同读取参数的本轮结果仍在前文，请依据原结果及其引用标记回答。本次未重新查询，也未产生新证据。原引用：[[evidence:${previous!.referenceId}]]`
                          : "本批已有相同参数的读取调用，请等待该调用结果，不重复查询。本次未执行查询，也未产生新证据；若原调用失败，可在后续步骤修正后重试。";
                return new ToolMessage({
                    name: request.toolCall.name,
                    tool_call_id: request.toolCall.id,
                    status: "error",
                    content,
                    artifact: {
                        [MCP_READ_GUARD_ARTIFACT]: {
                            runId: ctx.runId,
                            executionContextId: ctx.executionContextId,
                            reason,
                            count,
                        },
                    },
                });
            }
            let result: Awaited<ReturnType<typeof handler>>;
            try {
                result = await handler(request);
            } catch (error) {
                // 只转化官方参数校验错误；绝不吞掉审批中断、预算或权限异常。
                let cause: unknown = error;
                for (let depth = 0; depth < 8 && MiddlewareError.isInstance(cause); depth++)
                    cause = cause.cause;
                if (request.runtime.signal?.aborted || !ToolInvocationError.isInstance(cause))
                    throw error;
                result = new ToolMessage({
                    name: request.toolCall.name,
                    tool_call_id: request.toolCall.id,
                    status: "error",
                    content:
                        "读取参数不符合工具定义，本次未执行查询。请核对必填参数及类型，必要时发现其他适用工具或向用户澄清，不要反复猜测参数。",
                });
            }
            if (!ToolMessage.isInstance(result)) return result;
            request.runtime.signal?.throwIfAborted();
            const artifact = result.artifact as Record<string, unknown> | undefined;
            const receipt = artifact?.[QUERY_ARTIFACT] as
                | {
                      runId?: string;
                      evidence?: { referenceId?: string; query?: { schemaDigest?: string } };
                  }
                | undefined;
            const referenceId = receipt?.evidence?.referenceId;
            const success =
                result.status !== "error" &&
                receipt?.runId === ctx.runId &&
                receipt.evidence?.query?.schemaDigest === schemaDigest &&
                typeof referenceId === "string" &&
                /^mcp_[a-f0-9-]{36}$/.test(referenceId) &&
                result.text.includes(`[[evidence:${referenceId}]]`);
            if (!success && result.status !== "error") return result;
            return new ToolMessage({
                ...result,
                additional_kwargs: {
                    ...result.additional_kwargs,
                    [OBSERVATION_KEY]: {
                        scope,
                        fingerprint,
                        schemaDigest,
                        contentDigest: contentDigest(result),
                        step,
                        status: success ? "success" : "error",
                        ...(success ? { referenceId } : {}),
                    },
                },
            });
        },
    });
}
