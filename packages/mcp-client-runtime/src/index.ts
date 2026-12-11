/**
 * MCP 客户端运行时公共入口：工具发现与批准、LangChain 工具封装、
 * HTTP/stdio 传输连接、平台执行策略、查询 Evidence 与 Skill 目录。
 */

export {
    createApprovedMcpToolSnapshot,
    discoverMcpTools,
    type ApprovedMcpTool,
    type McpToolApproval,
    type McpToolCandidate,
    type McpToolSnapshot,
} from "./tool-discovery.js";
export {
    createMcpLangChainTools,
    McpToolInvocationError,
    type CreateMcpLangChainToolsOptions,
} from "./tool-factory.js";
export {
    connectDevelopmentStdioMcp,
    type DevelopmentStdioMcpConfig,
    type McpClientConnection,
} from "./transports/stdio.js";
export { PLATFORM_GOVERNANCE_META_KEY, type McpClientPort } from "./types.js";
export {
    connectApprovedHttpMcp,
    createRestrictedMcpFetch,
    validateHttpMcpEndpoint,
    type ApprovedHttpMcpEndpoint,
} from "./transports/http.js";

export {
    MCP_TOOL_EXECUTION_POLICY,
    resolveMcpToolExecutionDecision,
    type McpToolRiskLevel,
    type McpToolExecutionDecision,
} from "./tool-execution-policy.js";
export { MCP_QUERY_EVIDENCE_ARTIFACT, digestMcpResult } from "./query-evidence.js";
export {
    MCP_SKILL_CATALOG_URI,
    parseMcpSkillApprovals,
    readApprovedMcpSkills,
    reviewMcpSkills,
    type McpSkillApproval,
    type VerifiedMcpSkill,
} from "./skills.js";
