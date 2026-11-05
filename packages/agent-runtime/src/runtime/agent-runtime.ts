/** agent运行时模块，负责 src/runtime 下的实现。 */

import type { BaseLanguageModel } from "@langchain/core/language_models/base";
import type { StructuredToolInterface } from "@langchain/core/tools";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import {
    createDeepAgent,
    FilesystemBackend,
    type AnySubAgent,
    type FilesystemPermission,
} from "deepagents";

import { runContextSchema } from "../context/run-context.js";
import { createMcpToolRouting } from "./mcp-tool-routing.js";
import { createMcpReadGuard } from "./mcp-read-guard.js";
import { AGENT_SYSTEM_PROMPT } from "./system-prompt.js";
import {
    createRuntimePolicyMiddleware,
    resolveAgentRuntimePolicy,
    type AgentRuntimePolicyInput,
} from "./runtime-policy.js";

export interface AgentRuntimeOptions {
    model: BaseLanguageModel;
    tools?: readonly StructuredToolInterface[];
    checkpointer?: BaseCheckpointSaver;
    workspaceRoot?: string;
    skills?: string[];
    subagents?: readonly AnySubAgent[];
    permissions?: readonly FilesystemPermission[];
    runtimePolicy?: AgentRuntimePolicyInput;
}

/** 创建Agent运行时。 */
export function createAgentRuntime(options: AgentRuntimeOptions) {
    const runtimePolicy = resolveAgentRuntimePolicy(options.runtimePolicy);
    const backend = options.workspaceRoot
        ? new FilesystemBackend({ rootDir: options.workspaceRoot, virtualMode: true })
        : undefined;

    const tools = [...(options.tools ?? [])];
    const toolRouting = createMcpToolRouting(tools);

    return createDeepAgent({
        model: options.model,
        tools,
        middleware: [
            ...(toolRouting ? [toolRouting.middleware] : []),
            createMcpReadGuard(tools),
            ...createRuntimePolicyMiddleware(options.model, runtimePolicy),
        ],
        systemPrompt: AGENT_SYSTEM_PROMPT,
        contextSchema: runContextSchema,
        ...(options.checkpointer === undefined ? {} : { checkpointer: options.checkpointer }),
        ...(backend === undefined ? {} : { backend }),
        ...(options.skills === undefined ? {} : { skills: options.skills }),
        ...(options.permissions === undefined ? {} : { permissions: [...options.permissions] }),
        ...(options.subagents === undefined ? {} : { subagents: options.subagents }),
    });
}
