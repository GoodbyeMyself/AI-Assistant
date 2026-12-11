/** 封装 Deep Agents 创建流程，串联 MCP 路由、读取守卫与平台运行时策略中间件。 */

import type { BaseLanguageModel } from "@langchain/core/language_models/base";
import { ToolMessage } from "@langchain/core/messages";
import type { StructuredToolInterface } from "@langchain/core/tools";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import {
    createDeepAgent,
    FilesystemBackend,
    type AnySubAgent,
    type FilesystemPermission,
} from "deepagents";
import { createMiddleware } from "langchain";

import { runContextSchema } from "../context/run-context.js";
import { createMcpToolRouting, MCP_TOOL_ROUTER, QUERY_TOOL_SEARCH } from "./mcp-tool-routing.js";
import { createMcpReadGuard } from "./mcp-read-guard.js";
import { AGENT_SYSTEM_PROMPT } from "./system-prompt.js";
import {
    createRuntimePolicyMiddleware,
    resolveAgentRuntimePolicy,
    type AgentRuntimePolicyInput,
} from "./runtime-policy.js";

/** 创建平台 Agent 时由 agent-server 注入的运行时配置。 */
export interface AgentRuntimeOptions {
    memoryContext?: string;
    /** 仅允许当前服务端批准的 MCP 查询工具。 */
    readOnlyEvaluation?: boolean;

    /** 本轮 Run 使用的语言模型实例。 */
    model: BaseLanguageModel;

    /** 已批准的结构化工具（含 MCP 与平台工具）；会经路由与读取守卫中间件治理。 */
    tools?: readonly StructuredToolInterface[];

    /** LangGraph 检查点存储；传入时支持会话/Run 状态持久化与恢复。 */
    checkpointer?: BaseCheckpointSaver;

    /** Agent 工作区根目录；设置后启用虚拟模式文件后端，供 Deep Agents 文件类能力使用。 */
    workspaceRoot?: string;

    /** 当前 Run 可用的受治理 Skill 标识列表，由 Deep Agents 按平台规则加载。 */
    skills?: string[];

    /** 可委派执行的子 Agent 定义；未设置时不启用子 Agent 编排。 */
    subagents?: readonly AnySubAgent[];

    /** 文件系统后端权限约束，与 workspace 配合限制读写范围。 */
    permissions?: readonly FilesystemPermission[];

    /** 上下文压缩、调用限额与回答校验策略；省略时使用包内默认 frozen 策略。 */
    runtimePolicy?: AgentRuntimePolicyInput;
}

/**
 * 创建带平台治理中间件的 Deep Agent 实例。
 *
 * 可选挂载虚拟文件后端，并将外部工具与 MCP 路由、读取守卫、策略栈按固定顺序接入。
 */
export function createAgentRuntime(options: AgentRuntimeOptions) {
    const runtimePolicy = resolveAgentRuntimePolicy(options.runtimePolicy);

    // 指定 workspace 时使用虚拟模式，限制 Agent 文件操作在逻辑根目录内。
    const readOnly = options.readOnlyEvaluation === true;
    const backend =
        !readOnly && options.workspaceRoot
            ? new FilesystemBackend({ rootDir: options.workspaceRoot, virtualMode: true })
            : undefined;

    const tools = (options.tools ?? []).filter((tool) => {
        if (!readOnly) return true;
        const metadata =
            "metadata" in tool && typeof tool.metadata === "object" && tool.metadata !== null
                ? (tool.metadata as Record<string, unknown>)
                : undefined;
        return (
            metadata?.["assistantMcpRisk"] === "read" &&
            typeof metadata["assistantMcpSchemaDigest"] === "string"
        );
    });
    const toolRouting = createMcpToolRouting(tools);
    const allowed = new Set(tools.map((tool) => tool.name));
    if (toolRouting) {
        allowed.add(MCP_TOOL_ROUTER);
        allowed.add(QUERY_TOOL_SEARCH);
    }
    const evaluationScope = createMiddleware({
        name: "EvaluationReadOnlyScope",
        wrapModelCall: (request, handler) =>
            handler({
                ...request,
                tools: request.tools.filter(
                    (tool) => typeof tool.name === "string" && allowed.has(tool.name),
                ),
            }),
        wrapToolCall: (request, handler) => {
            const { name, id } = request.toolCall;
            if (allowed.has(name)) return handler(request);
            if (!id) throw new Error("Evaluation tool call requires an identity.");
            return new ToolMessage({
                name,
                tool_call_id: id,
                status: "error",
                content: "离线评测只允许已批准的查询工具。",
            });
        },
    });

    // 以下字段顺序与 Deep Agents 约定一致；中间件栈顺序影响 wrap 链，不可随意调整。
    return createDeepAgent({
        model: options.model,
        tools,

        middleware: [
            ...(readOnly ? [evaluationScope] : []),
            // MCP 意图路由：限制可见工具 schema，并校验 write/destructive 分组。
            ...(toolRouting ? [toolRouting.middleware] : []),
            // 同 Run 内 MCP 读取去重与连续参数错误上限。
            createMcpReadGuard(tools),
            // 敏感输入、工具清单提示、摘要与模型/工具调用限额。
            ...createRuntimePolicyMiddleware(options.model, runtimePolicy, options.memoryContext),
        ],

        systemPrompt: AGENT_SYSTEM_PROMPT,
        // Run 上下文由 agent-server 注入，供读取守卫等中间件校验主体与授权引用。
        contextSchema: runContextSchema,

        // 以下为可选 Deep Agents 能力：未配置时不写入入参，沿用库内默认行为。
        // 会话/Run 检查点持久化。
        ...(options.checkpointer === undefined ? {} : { checkpointer: options.checkpointer }),
        // 虚拟 workspace 文件后端。
        ...(backend === undefined ? {} : { backend }),
        // 受治理 Skill 列表。
        ...(readOnly || options.skills === undefined ? {} : { skills: options.skills }),
        // 文件权限；复制一份，避免只读数组传入后被框架改写。
        ...(readOnly || options.permissions === undefined
            ? {}
            : { permissions: [...options.permissions] }),
        // 子 Agent 编排。
        ...(readOnly
            ? { subagents: [] }
            : options.subagents === undefined
              ? {}
              : { subagents: options.subagents }),
    });
}
