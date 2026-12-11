/** Token 用量统计。 */

import {
    BaseCallbackHandler,
    type NewTokenIndices,
    type HandleLLMNewTokenCallbackFields,
} from "@langchain/core/callbacks/base";
import type { BaseMessage } from "@langchain/core/messages";
import type { Serialized } from "@langchain/core/load/serializable";
import type { LLMResult } from "@langchain/core/outputs";
import type { TokenUsageCall } from "@assistant/contracts";
import type { UsageRepository } from "./usage-repository.js";

/** 将 LangChain 输出规范为 plain object（非数组）。 */
const object = (value: unknown): Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};

/** 解析 provider 上报的非负 token 数；非法则 undefined。 */
const count = (value: unknown): number | undefined =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
type Tokens = Pick<
    TokenUsageCall,
    "inputTokens" | "outputTokens" | "totalTokens" | "cachedInputTokens" | "reasoningTokens"
>;

/** Only provider-reported fields, never estimatedTokenUsage or text length. */
export function readTokenUsage(output: unknown): Tokens {
    const result = object(output),
        generations = Array.isArray(result["generations"]) ? result["generations"] : [];
    const candidates: {
        value: Record<string, unknown>;
        native: boolean;
        raw: Record<string, unknown>;
    }[] = [];
    for (const group of generations) {
        if (!Array.isArray(group)) continue;
        // A single completion usage covers all choices. Never sum usage duplicated across choices.
        for (const generation of group) {
            const message = object(object(generation)["message"]),
                response = object(message["response_metadata"]);
            candidates.push({
                value: object(message["usage_metadata"]),
                native: true,
                raw: object(response["usage"]),
            });
            candidates.push({
                value: object(response["usage"]),
                native: false,
                raw: object(response["usage"]),
            });
        }
    }
    const llm = object(result["llmOutput"]);
    candidates.push({
        value: object(llm["tokenUsage"]),
        native: false,
        raw: object(llm["tokenUsage"]),
    });
    candidates.push({ value: object(llm["usage"]), native: false, raw: object(llm["usage"]) });
    for (const { value, native, raw } of candidates) {
        const input = count(
            value[native ? "input_tokens" : "prompt_tokens"] ?? value["promptTokens"],
        );
        const outputCount = count(
            value[native ? "output_tokens" : "completion_tokens"] ?? value["completionTokens"],
        );
        const total = count(value["total_tokens"] ?? value["totalTokens"]);
        if (
            input === undefined ||
            outputCount === undefined ||
            total === undefined ||
            total < input + outputCount
        )
            continue;
        const cached = count(
            object(value["input_token_details"])["cache_read"] ??
                object(value["prompt_tokens_details"])["cached_tokens"] ??
                raw["prompt_cache_hit_tokens"],
        );
        const reasoning = count(
            object(value["output_token_details"])["reasoning"] ??
                object(value["completion_tokens_details"])["reasoning_tokens"] ??
                object(raw["completion_tokens_details"])["reasoning_tokens"],
        );
        return {
            inputTokens: input,
            outputTokens: outputCount,
            totalTokens: total,
            ...(cached === undefined || cached > input ? {} : { cachedInputTokens: cached }),
            ...(reasoning === undefined || reasoning > outputCount
                ? {}
                : { reasoningTokens: reasoning }),
        };
    }
    return {};
}

export interface UsageBudgetGuard {
    before(id: string, payload: unknown, extra?: Record<string, unknown>): Promise<void>;
    after(id: string, total?: number): Promise<void>;
}
export type UsageBinding = Omit<
    TokenUsageCall,
    "id" | "parentCallId" | "startedAt" | "finishedAt" | "outcome" | keyof Tokens
>;

/** An inherited official callback captures model, summary and subagent calls, not SSE chunks. */
export class UsageCollector extends BaseCallbackHandler {
    name = "platform_token_usage";
    override awaitHandlers = true;
    override raiseError = true;
    private readonly starting = new Map<string, Promise<void>>();
    private readonly active = new Map<string, TokenUsageCall>();
    private readonly ended = new Set<string>();
    private readonly reported = new Map<string, Tokens>();

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly repository: UsageRepository,
        private readonly binding: UsageBinding,
        private readonly budget?: UsageBudgetGuard,
    ) {
        super();
    }

    /** 启动当前状态。 */
    private start(
        id: string,
        parent?: string,
        payload?: unknown,
        extra?: Record<string, unknown>,
    ): Promise<void> {
        const pending = this.starting.get(id);
        if (pending) return pending;
        const task = this.startOnce(id, parent, payload, extra);
        this.starting.set(id, task);
        void task.finally(() => this.starting.delete(id)).catch(() => undefined);
        return task;
    }

    /** 同一 LangChain run id 只登记一次用量（并发 handler 去重）。 */
    private async startOnce(
        id: string,
        parent?: string,
        payload?: unknown,
        extra?: Record<string, unknown>,
    ): Promise<void> {
        if (this.active.has(id) || this.ended.has(id)) return;
        await this.budget?.before(id, payload, extra);
        const record: TokenUsageCall = {
            ...this.binding,
            id,
            ...(parent ? { parentCallId: parent } : {}),
            startedAt: new Date().toISOString(),
            outcome: "running",
        };
        try {
            await this.repository.start(record);
        } catch (error) {
            await this.budget?.after(id);
            throw error;
        }
        this.active.set(id, record);
    }

    /** Chat 模型调用开始：登记 running 用量并触发预算预留。 */
    override handleChatModelStart(
        _llm: Serialized,
        messages: BaseMessage[][],
        id: string,
        parent?: string,
        extra?: Record<string, unknown>,
    ): Promise<void> {
        return this.start(id, parent, messages, extra);
    }

    /** 文本 LLM 调用开始。 */
    override handleLLMStart(
        _llm: Serialized,
        prompts: string[],
        id: string,
        parent?: string,
        extra?: Record<string, unknown>,
    ): Promise<void> {
        return this.start(id, parent, prompts, extra);
    }

    /** 模型成功返回：写入 provider 上报 token 并释放预算。 */
    override async handleLLMEnd(output: LLMResult, id: string): Promise<void> {
        const tokens = readTokenUsage(output);
        await this.end(
            id,
            "succeeded",
            tokens.totalTokens === undefined ? (this.reported.get(id) ?? {}) : tokens,
        );
    }

    /** 流式 chunk 携带 usage 时缓存，供 end 时补全。 */
    override handleLLMNewToken(
        _token: string,
        _indices: NewTokenIndices,
        id: string,
        _parent?: string,
        _tags?: string[],
        fields?: HandleLLMNewTokenCallbackFields,
    ): void {
        const tokens = readTokenUsage({ generations: [[fields?.chunk]] });
        if (tokens.totalTokens !== undefined) this.reported.set(id, tokens);
    }

    /** 模型失败或取消：尽量附带最后一次 partial usage。 */
    override async handleLLMError(
        error: Error,
        id: string,
        _parent?: string,
        _tags?: string[],
        extra?: Record<string, unknown>,
    ): Promise<void> {
        // Some providers attach the last partial generation. Unknown remains unknown otherwise.
        const tokens = readTokenUsage(extra);
        await this.end(
            id,
            error.name === "AbortError" ? "cancelled" : "failed",
            tokens.totalTokens === undefined ? (this.reported.get(id) ?? {}) : tokens,
        );
    }

    /** 结束当前状态。 */
    private async end(
        id: string,
        outcome: TokenUsageCall["outcome"],
        tokens: Tokens,
    ): Promise<void> {
        const started = this.active.get(id);
        if (!started || this.ended.has(id)) return;
        await this.repository.finish({
            ...started,
            ...tokens,
            outcome,
            finishedAt: new Date().toISOString(),
        });
        await this.budget?.after(id, tokens.totalTokens);
        this.ended.add(id);
        this.active.delete(id);
        this.reported.delete(id);
    }

    /** Run 结束时将仍 running 的 model call 记为 unknown 并结算预算。 */
    async finalize(): Promise<void> {
        for (const id of this.active.keys())
            await this.end(id, "unknown", this.reported.get(id) ?? {});
    }
}
