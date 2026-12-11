/** 创建 Deep Agents 平台 Runtime（模型、Tool、Checkpointer 与 Policy 注入）。 */

import {
    contextCommandUpdate,
    createAgentRuntime,
    resolveAgentRuntimePolicy,
    type AgentRuntimePolicyInput,
} from "@assistant/agent-runtime";
import type { BaseLanguageModel } from "@langchain/core/language_models/base";
import type { BaseMessage } from "@langchain/core/messages";
import type { StructuredToolInterface } from "@langchain/core/tools";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import type { FilesystemPermission } from "deepagents";
import { createChartTool } from "../modules/session/execution/chart-tool.js";
import { createStatisticsTool } from "../modules/session/execution/statistics-tool.js";

/** Platform composition boundary. Business tools enter only through the MCP client runtime. */
export function createAgentPlatformRuntime(options: {
    readOnlyEvaluation?: true;
    memoryContext?: string;
    model: BaseLanguageModel;
    tools?: readonly StructuredToolInterface[];
    checkpointer?: BaseCheckpointSaver;
    workspaceRoot?: string;
    skills?: string[];
    permissions?: readonly FilesystemPermission[];
    runtimePolicy?: AgentRuntimePolicyInput;
}) {
    const runtimePolicy = resolveAgentRuntimePolicy(options.runtimePolicy);
    const tools = [...(options.tools ?? [])];
    if (!options.readOnlyEvaluation) tools.push(createChartTool(), createStatisticsTool());
    if (new Set(tools.map((entry) => entry.name)).size !== tools.length)
        throw new Error("Configured Tool names conflict with a reserved platform Tool.");
    const agent = createAgentRuntime({
        model: options.model,
        tools,
        runtimePolicy,
        ...(options.memoryContext ? { memoryContext: options.memoryContext } : {}),
        ...(options.readOnlyEvaluation ? { readOnlyEvaluation: true } : {}),
        ...(options.checkpointer === undefined ? {} : { checkpointer: options.checkpointer }),
        ...(options.workspaceRoot === undefined ? {} : { workspaceRoot: options.workspaceRoot }),
        ...(options.skills === undefined ? {} : { skills: [...options.skills] }),
        ...(options.permissions === undefined ? {} : { permissions: [...options.permissions] }),
    });
    type CheckpointConfig = Parameters<typeof agent.getState>[0];
    const checkpointGraph = agent as unknown as {
        getState(config: CheckpointConfig): Promise<{ values?: { messages?: BaseMessage[] } }>;
        updateState(
            config: CheckpointConfig,
            update: { messages: BaseMessage[] },
        ): Promise<unknown>;
    };
    // 使用同一个线程检查点更新模型消息，聊天列表由会话存储独立维护。
    const maintainContext = async (config: CheckpointConfig) => {
        const state = await checkpointGraph.getState(config);
        const update = await contextCommandUpdate(
            state.values?.messages ?? [],
            options.model,
            runtimePolicy,
            config,
        );
        if (!update) return false;
        config.signal?.throwIfAborted();
        await checkpointGraph.updateState(config, update);
        return true;
    };
    // 摘要内容仅用于判断检查点是否发生变化，不写入公开事件。
    const contextSummary = async (config: CheckpointConfig) => {
        const state = await checkpointGraph.getState(config);
        const summary = state.values?.messages?.find(
            (message) => message.additional_kwargs["lc_source"] === "summarization",
        );
        const content = summary?.content;
        if (
            typeof content !== "string" ||
            !content.split("\n\n").slice(1).join("\n\n").trim() ||
            /Error generating summary:|Previous conversation was too long to summarize\./.test(
                content,
            )
        )
            return;
        return JSON.stringify([summary?.id, content]);
    };
    const contextMessages = async (config: CheckpointConfig) =>
        (await checkpointGraph.getState(config)).values?.messages ?? [];
    return { agent, runtimePolicy, tools, maintainContext, contextSummary, contextMessages };
}
