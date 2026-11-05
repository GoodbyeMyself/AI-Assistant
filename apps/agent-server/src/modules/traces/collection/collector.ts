/** 运行追踪、归档与审计。 */

import {
    BaseCallbackHandler,
    type NewTokenIndices,
    type HandleLLMNewTokenCallbackFields,
} from "@langchain/core/callbacks/base";
import type { BaseMessage } from "@langchain/core/messages";
import type { Serialized } from "@langchain/core/load/serializable";
import type { LLMResult } from "@langchain/core/outputs";
import type { RunTraceSpan } from "@assistant/contracts";
import type { TraceRepository, StoredSpan } from "../persistence/repository.js";
import type { TracePayloadCodec } from "../security/payload.js";
import { readTokenUsage } from "../../usage/usage-collector.js";

/** 将未知值规范为可安全读取的对象字面量。 */
const object = (value: unknown): Record<string, unknown> =>
    typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** 多模态内容只保留文本块；其余块仅记录类型以免泄露二进制。 */
function content(value: unknown): unknown {
    if (!Array.isArray(value)) return value;
    return value.map((block) => {
        const item = object(block);
        const type = typeof item["type"] === "string" ? item["type"] : "unknown";
        return ["text", "input_text", "output_text"].includes(type) &&
            typeof item["text"] === "string"
            ? { type, text: item["text"] }
            : { type, omitted: true };
    });
}

/** 从 LangChain 消息结构提取可追踪的 content 与 tool_calls。 */
function message(value: unknown): unknown {
    const m = object(value);
    return {
        content: content(m["content"]),
        ...(Array.isArray(m["tool_calls"]) ? { toolCalls: m["tool_calls"] } : {}),
    };
}

/** 从 invocation_params 截取允许写入 trace 的模型参数子集。 */
function parameters(extra?: Record<string, unknown>): unknown {
    const params = object(extra?.["invocation_params"]);
    return Object.fromEntries(
        ["model", "temperature", "top_p", "max_tokens", "tools", "tool_choice", "response_format"]
            .filter((key) => params[key] !== undefined)
            .map((key) => [key, params[key]]),
    );
}

/** Official inherited callbacks capture model/summary/subagent calls without changing the agent loop. */
export class TraceCollector extends BaseCallbackHandler {
    name = "platform_run_trace";
    override awaitHandlers = true;
    override raiseError = true;
    private readonly active = new Map<string, StoredSpan>();

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly repository: TraceRepository,
        private readonly codec: TracePayloadCodec,
        private readonly runId: string,
        private readonly tenantId: string,
    ) {
        super();
    }

    /** 持久化当前状态。 */
    private async persist(span: StoredSpan): Promise<void> {
        try {
            await this.repository.put(span);
        } catch {
            await this.repository.reportFailure(span.runId, this.tenantId);
            throw new Error("Run trace persistence failed.");
        }
    }

    /** span 载荷加解密用的 AAD 绑定串（租户、Run、span、方向）。 */
    private binding(id: string, side: string): string {
        return `${this.tenantId}:${this.runId}:${id}:${side}`;
    }

    /** 启动当前状态。 */
    private async start(
        id: string,
        kind: RunTraceSpan["kind"],
        input: unknown,
        parent?: string,
        name?: string,
        toolCallId?: string,
    ): Promise<void> {
        if (this.active.has(id)) return;
        const span: StoredSpan = {
            id,
            runId: this.runId,
            kind,
            name: name && /^[\w.\-/ :]{1,160}$/.test(name) ? name : kind,
            ...(parent ? { parentId: parent } : {}),
            ...(toolCallId ? { toolCallId } : {}),
            startedAt: new Date().toISOString(),
            status: "running",
            ...(kind === "tool" ? { inputStage: "tool-request" as const } : {}),
            input:
                kind === "chain"
                    ? { state: "disabled", policyVersion: "metadata-only" }
                    : this.codec.capture(input, this.binding(id, "input")),
        };
        await this.persist(span);
        this.active.set(id, span);
    }

    /** 结束当前状态。 */
    private async end(
        id: string,
        status: StoredSpan["status"],
        output?: unknown,
        errorCode?: string,
        errorStatus?: number,
    ): Promise<void> {
        const span = this.active.get(id);
        if (!span) return;
        await this.persist({
            ...span,
            status,
            finishedAt: new Date().toISOString(),
            ...(output === undefined
                ? {}
                : {
                      output: span.output ?? this.codec.capture(output, this.binding(id, "output")),
                  }),
            ...(errorCode ? { errorCode } : {}),
            ...(errorStatus === undefined ? {} : { errorStatus }),
        });
        this.active.delete(id);
    }

    /** 响应 platform.mcp.* 事件，更新 tool span 的 MCP 入参/结果快照。 */
    override async handleCustomEvent(name: string, value: unknown, id: string): Promise<void> {
        const span = this.active.get(id);
        if (!span || span.kind !== "tool") return;
        const data = object(value);
        let updated: StoredSpan;
        if (
            name === "platform.mcp.invoking" &&
            typeof data["serverId"] === "string" &&
            typeof data["toolName"] === "string" &&
            typeof data["schemaDigest"] === "string"
        ) {
            updated = {
                ...span,
                serverId: data["serverId"],
                toolName: data["toolName"],
                schemaDigest: data["schemaDigest"],
                inputStage: "mcp-invocation",
                input: this.codec.capture(data["arguments"], this.binding(id, "input")),
            };
        } else if (name === "platform.mcp.returned" && span.inputStage === "mcp-invocation") {
            updated = {
                ...span,
                output: this.codec.capture(data["result"], this.binding(id, "output")),
            };
        } else return;
        await this.persist(updated);
        this.active.set(id, updated);
    }

    /** LangChain chain 开始：chain 输入按策略不快照，仅 metadata。 */
    override handleChainStart(
        chain: Serialized,
        _inputs: unknown,
        id: string,
        _runType?: string,
        _tags?: string[],
        _metadata?: Record<string, unknown>,
        runName?: string,
        parent?: string,
    ): Promise<void> {
        return this.start(id, "chain", undefined, parent, runName ?? chain?.name);
    }

    /** chain 正常结束。 */
    override handleChainEnd(_output: unknown, id: string): Promise<void> {
        return this.end(id, "completed");
    }

    /** chain 失败或 GraphInterrupt。 */
    override handleChainError(error: Error, id: string): Promise<void> {
        return this.end(
            id,
            error.name === "GraphInterrupt" ? "interrupted" : "failed",
            undefined,
            error.name === "GraphInterrupt" ? "CHAIN_INTERRUPTED" : "CHAIN_FAILED",
        );
    }

    /** Chat 模型调用开始：快照消息结构与 invocation 参数。 */
    override handleChatModelStart(
        _llm: Serialized,
        messages: BaseMessage[][],
        id: string,
        parent?: string,
        extra?: Record<string, unknown>,
    ): Promise<void> {
        return this.start(
            id,
            "model",
            {
                messages: messages.map((group) =>
                    group.map((m) => ({ role: m.getType(), ...object(message(m)) })),
                ),
                parameters: parameters(extra),
            },
            parent,
        );
    }

    /** 文本 LLM 调用开始：快照 prompts 与参数。 */
    override handleLLMStart(
        _llm: Serialized,
        prompts: string[],
        id: string,
        parent?: string,
        extra?: Record<string, unknown>,
    ): Promise<void> {
        return this.start(id, "model", { prompts, parameters: parameters(extra) }, parent);
    }

    /** 模型返回：记录 generations 并合并 token 用量。 */
    override handleLLMEnd(output: LLMResult, id: string): Promise<void> {
        this.recordUsage(id, readTokenUsage(output));
        return this.end(id, "completed", {
            generations: output.generations.map((group) =>
                group.map((g) => {
                    const m = object(g)["message"];
                    return m ? message(m) : { text: g.text };
                }),
            ),
        });
    }

    /** 记录用量。 */
    private recordUsage(id: string, usage: ReturnType<typeof readTokenUsage>): void {
        const span = this.active.get(id);
        if (
            span &&
            usage.inputTokens !== undefined &&
            usage.outputTokens !== undefined &&
            usage.totalTokens !== undefined
        )
            this.active.set(id, {
                ...span,
                usage: {
                    inputTokens: usage.inputTokens,
                    outputTokens: usage.outputTokens,
                    totalTokens: usage.totalTokens,
                },
            });
    }

    /** 流式 token：从 chunk metadata 增量更新 span 用量。 */
    override handleLLMNewToken(
        _token: string,
        _indices: NewTokenIndices,
        id: string,
        _parent?: string,
        _tags?: string[],
        fields?: HandleLLMNewTokenCallbackFields,
    ): void {
        this.recordUsage(id, readTokenUsage({ generations: [[fields?.chunk]] }));
    }

    /** 模型错误或 Abort：附带 HTTP status（若 provider 提供）。 */
    override handleLLMError(
        error: Error,
        id: string,
        _parent?: string,
        _tags?: string[],
        extra?: Record<string, unknown>,
    ): Promise<void> {
        this.recordUsage(id, readTokenUsage(extra));
        const status = object(error)["status"];
        return this.end(
            id,
            error.name === "AbortError" ? "interrupted" : "failed",
            undefined,
            "MODEL_CALL_FAILED",
            typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599
                ? status
                : undefined,
        );
    }

    /** 工具调用开始：解析 JSON 入参并关联 toolCallId。 */
    override handleToolStart(
        tool: Serialized,
        input: string,
        id: string,
        parent?: string,
        _tags?: string[],
        _metadata?: Record<string, unknown>,
        runName?: string,
        toolCallId?: string,
    ): Promise<void> {
        let parsed: unknown = input;
        try {
            parsed = JSON.parse(input) as unknown;
        } catch {
            /* Plain string tool input. */
        }
        return this.start(id, "tool", parsed, parent, runName ?? tool.name ?? "tool", toolCallId);
    }

    /** 工具返回：只快照 content，不含 artifact 内证据查询参数。 */
    override handleToolEnd(output: unknown, id: string): Promise<void> {
        // ToolMessage.artifact may contain internal evidence query parameters; never snapshot it.
        const m = object(output);
        return this.end(
            id,
            m["status"] === "error" ? "failed" : "completed",
            "content" in m ? { content: content(m["content"]) } : output,
        );
    }

    /** 工具失败、图中断或 Abort。 */
    override handleToolError(error: Error, id: string): Promise<void> {
        const interrupted =
            error.name === "GraphInterrupt" ||
            error.name === "NodeInterrupt" ||
            error.name === "AbortError";
        return this.end(
            id,
            interrupted ? "interrupted" : "failed",
            undefined,
            interrupted ? "TOOL_INTERRUPTED" : "TOOL_CALL_FAILED",
        );
    }

    /** Run 结束时将仍活跃的 span 标记为 unknown 并落库。 */
    async finalize(): Promise<void> {
        for (const id of this.active.keys()) await this.end(id, "unknown");
    }
}
