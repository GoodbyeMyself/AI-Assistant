/** 创建 Deep Agents 平台 Runtime（模型、Tool、Checkpointer 与 Policy 注入）。 */

import {
    createAgentRuntime,
    resolveAgentRuntimePolicy,
    type AgentRuntimePolicyInput,
} from "@assistant/agent-runtime";
import type { BaseLanguageModel } from "@langchain/core/language_models/base";
import type { StructuredToolInterface } from "@langchain/core/tools";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import type { FilesystemPermission } from "deepagents";
import { createChartTool } from "../modules/session/execution/chart-tool.js";
import { createStatisticsTool } from "../modules/session/execution/statistics-tool.js";

/** Platform composition boundary. Business tools enter only through the MCP client runtime. */
export function createAgentPlatformRuntime(options: {
    readOnlyEvaluation?: true;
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
        ...(options.readOnlyEvaluation ? { readOnlyEvaluation: true } : {}),
        ...(options.checkpointer === undefined ? {} : { checkpointer: options.checkpointer }),
        ...(options.workspaceRoot === undefined ? {} : { workspaceRoot: options.workspaceRoot }),
        ...(options.skills === undefined ? {} : { skills: [...options.skills] }),
        ...(options.permissions === undefined ? {} : { permissions: [...options.permissions] }),
    });
    return { agent, runtimePolicy, tools };
}
