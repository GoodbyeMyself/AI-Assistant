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

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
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
    const input = count(value[native ? "input_tokens" : "prompt_tokens"] ?? value["promptTokens"]);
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
      ...(reasoning === undefined || reasoning > outputCount ? {} : { reasoningTokens: reasoning }),
    };
  }
  return {};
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
  private readonly active = new Map<string, TokenUsageCall>();
  private readonly ended = new Set<string>();
  private readonly reported = new Map<string, Tokens>();
  constructor(
    private readonly repository: UsageRepository,
    private readonly binding: UsageBinding,
  ) {
    super();
  }
  private async start(id: string, parent?: string): Promise<void> {
    if (this.active.has(id) || this.ended.has(id)) return;
    const record: TokenUsageCall = {
      ...this.binding,
      id,
      ...(parent ? { parentCallId: parent } : {}),
      startedAt: new Date().toISOString(),
      outcome: "running",
    };
    await this.repository.start(record);
    this.active.set(id, record);
  }
  override handleChatModelStart(
    _llm: Serialized,
    _messages: BaseMessage[][],
    id: string,
    parent?: string,
  ): Promise<void> {
    return this.start(id, parent);
  }
  override handleLLMStart(
    _llm: Serialized,
    _prompts: string[],
    id: string,
    parent?: string,
  ): Promise<void> {
    return this.start(id, parent);
  }
  override async handleLLMEnd(output: LLMResult, id: string): Promise<void> {
    const tokens = readTokenUsage(output);
    await this.end(
      id,
      "succeeded",
      tokens.totalTokens === undefined ? (this.reported.get(id) ?? {}) : tokens,
    );
  }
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
  private async end(id: string, outcome: TokenUsageCall["outcome"], tokens: Tokens): Promise<void> {
    const started = this.active.get(id);
    if (!started || this.ended.has(id)) return;
    await this.repository.finish({
      ...started,
      ...tokens,
      outcome,
      finishedAt: new Date().toISOString(),
    });
    this.ended.add(id);
    this.active.delete(id);
    this.reported.delete(id);
  }
  async finalize(): Promise<void> {
    for (const id of this.active.keys()) await this.end(id, "unknown", this.reported.get(id) ?? {});
  }
}
