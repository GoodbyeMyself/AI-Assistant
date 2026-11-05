/** 运行时策略模块，负责 src/runtime 下的实现。 */

import { SystemMessage } from "@langchain/core/messages";
import type { BaseLanguageModel } from "@langchain/core/language_models/base";
import {
    createMiddleware,
    modelCallLimitMiddleware,
    summarizationMiddleware,
    toolCallLimitMiddleware,
    type AgentMiddleware,
} from "langchain";
import { assertSensitiveInputSafe } from "@assistant/contracts";
import { z } from "zod";

interface SummarizationMiddlewareOptions {
    readonly model: BaseLanguageModel;
    readonly trigger: { readonly tokens: number };
    readonly keep: { readonly messages: number };
    readonly trimTokensToSummarize: number;
}

interface CallLimitMiddlewareOptions {
    readonly runLimit: number;
    readonly exitBehavior: "error";
}

type MiddlewareFactory<Options> = (options: Options) => AgentMiddleware;

// langchain@1.5.10 builds these option types through its Zod v3/v4 interop
// helpers. With this workspace's verified Zod 4 override and
// exactOptionalPropertyTypes, the published declarations collapse the three
// parameters to never/undefined. Keep the workaround at this third-party
// boundary and describe only the options confirmed in the locked source tag.
const createSummarizationMiddleware =
    summarizationMiddleware as unknown as MiddlewareFactory<SummarizationMiddlewareOptions>;
const createToolCallLimitMiddleware =
    toolCallLimitMiddleware as unknown as MiddlewareFactory<CallLimitMiddlewareOptions>;
const createModelCallLimitMiddleware =
    modelCallLimitMiddleware as unknown as MiddlewareFactory<CallLimitMiddlewareOptions>;

const contextCompressionPolicySchema = z
    .object({
        triggerTokens: z.number().int().positive().default(40_000),
        keepRecentMessages: z.number().int().positive().default(24),
        trimTokensToSummarize: z.number().int().positive().default(32_000),
    })
    .strict()
    .default({
        triggerTokens: 40_000,
        keepRecentMessages: 24,
        trimTokensToSummarize: 32_000,
    });

const runtimeLimitPolicySchema = z
    .object({
        recursionLimit: z.number().int().positive().default(256),
        maxToolCallsPerRun: z.number().int().positive().default(12),
        maxModelCallsPerRun: z.number().int().positive().default(10),
        runTimeoutMs: z.number().int().positive().default(120_000),
    })
    .strict()
    .default({
        recursionLimit: 256,
        maxToolCallsPerRun: 12,
        maxModelCallsPerRun: 10,
        runTimeoutMs: 120_000,
    });

const answerValidationPolicySchema = z
    .object({
        maxAnswerCharacters: z.number().int().positive().default(50_000),
        requireEvidenceForBusinessResults: z.boolean().default(true),
        appendPartialDisclosure: z.boolean().default(true),
    })
    .strict()
    .default({
        maxAnswerCharacters: 50_000,
        requireEvidenceForBusinessResults: true,
        appendPartialDisclosure: true,
    });

export const agentRuntimePolicySchema = z
    .object({
        contextCompression: contextCompressionPolicySchema,
        limits: runtimeLimitPolicySchema,
        answerValidation: answerValidationPolicySchema,
    })
    .strict();

type DeepReadonly<T> = {
    readonly [Key in keyof T]: T[Key] extends object ? DeepReadonly<T[Key]> : T[Key];
};

export type AgentRuntimePolicy = DeepReadonly<z.output<typeof agentRuntimePolicySchema>>;
export type AgentRuntimePolicyInput = z.input<typeof agentRuntimePolicySchema>;

/** 提供freeze策略。 */
function freezePolicy(value: z.output<typeof agentRuntimePolicySchema>): AgentRuntimePolicy {
    Object.freeze(value.contextCompression);
    Object.freeze(value.limits);
    Object.freeze(value.answerValidation);
    return Object.freeze(value);
}

export const defaultAgentRuntimePolicy: AgentRuntimePolicy = freezePolicy(
    agentRuntimePolicySchema.parse({}),
);

/** 解析Agent运行时策略。 */
export function resolveAgentRuntimePolicy(input?: AgentRuntimePolicyInput): AgentRuntimePolicy {
    return freezePolicy(agentRuntimePolicySchema.parse(input ?? {}));
}

/**
 * Builds the project-governed middleware stack from public LangChain APIs.
 *
 * Deep Agents 1.14.2 already installs a middleware named
 * `SummarizationMiddleware`. Supplying the same named LangChain middleware is
 * intentional: Deep Agents replaces its auto-configured instance rather than
 * stacking a second summarizer, giving non-OpenAI-compatible models explicit
 * token thresholds.
 */
export function createRuntimePolicyMiddleware(
    model: BaseLanguageModel,
    policy: AgentRuntimePolicy,
): readonly AgentMiddleware[] {
    return [
        createMiddleware({
            name: "SensitiveDataGuard",
            beforeModel: (state) => {
                for (const message of state.messages) {
                    assertSensitiveInputSafe(message.content);
                    if ("tool_calls" in message) assertSensitiveInputSafe(message.tool_calls ?? []);
                }
            },
            wrapModelCall: async (request, handler) => {
                for (const message of request.messages) {
                    assertSensitiveInputSafe(message.content);
                    if ("tool_calls" in message) assertSensitiveInputSafe(message.tool_calls ?? []);
                }
                const response = await handler(request);
                assertSensitiveInputSafe(response.content);
                assertSensitiveInputSafe(response.tool_calls ?? []);
                return response;
            },
        }),
        createMiddleware({
            name: "CurrentToolInventory",
            wrapModelCall: async (request, handler) => {
                const names = (request.tools ?? []).flatMap((tool) =>
                    typeof tool === "string"
                        ? [tool]
                        : typeof tool === "object" &&
                            tool !== null &&
                            "name" in tool &&
                            typeof tool.name === "string"
                          ? [tool.name]
                          : [],
                );
                return handler({
                    ...request,
                    messages: [
                        ...request.messages,
                        new SystemMessage(
                            `# 本次调用的工具与身份边界
当前工具名称：${JSON.stringify(names)}
服务端清单只反映本次调用，不代表历史可用性。处理新请求时重新检查当前工具。
存在匹配的读取工具时，使用它核实当前业务事实，不要沿用先前“没有工具”的回答。
工具可见不构成授权，也不免除写操作确认。

回答身份问题时，区分助手应用与底层模型；应用身份以当前已批准的资源为准。
历史回答和智能体运行框架不构成模型供应商的权威信息。
不要主动声称模型厂商或系列；没有当前权威信息时说明无法确认，不猜测。`,
                        ),
                    ],
                });
            },
        }),
        createSummarizationMiddleware({
            model,
            trigger: { tokens: policy.contextCompression.triggerTokens },
            keep: { messages: policy.contextCompression.keepRecentMessages },
            trimTokensToSummarize: policy.contextCompression.trimTokensToSummarize,
        }),
        createToolCallLimitMiddleware({
            runLimit: policy.limits.maxToolCallsPerRun,
            exitBehavior: "error",
        }),
        createModelCallLimitMiddleware({
            runLimit: policy.limits.maxModelCallsPerRun,
            exitBehavior: "error",
        }),
    ];
}
