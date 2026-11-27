/** 集中导出 agent-runtime 包的公共 API。 */

export { runContextSchema, type RunContext } from "./context/run-context.js";
export { sanitizeDiagnostic } from "./diagnostics/sanitize-diagnostic.js";
export { createAgentRuntime, type AgentRuntimeOptions } from "./runtime/agent-runtime.js";
export {
    createMcpReadGuard,
    MCP_READ_GUARD_ARTIFACT,
    mcpReadGuardDecisionSchema,
} from "./runtime/mcp-read-guard.js";
export {
    createMcpToolRouting,
    MCP_TOOL_ROUTER,
    QUERY_TOOL_SEARCH,
} from "./runtime/mcp-tool-routing.js";
export {
    agentRuntimePolicySchema,
    contextCommandUpdate,
    countContextTokens,
    resolveAutoCompactTokenLimit,
    createRuntimePolicyMiddleware,
    defaultAgentRuntimePolicy,
    resolveAgentRuntimePolicy,
    type AgentRuntimePolicy,
    type AgentRuntimePolicyInput,
} from "./runtime/runtime-policy.js";
