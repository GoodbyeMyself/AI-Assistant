/**
 * 平台侧 MCP Tool 执行策略：风险等级到 execute/confirm 的映射，
 * 不受 MCP Server 自行关闭用户确认的影响。
 */
export const MCP_TOOL_EXECUTION_POLICY = Object.freeze({
    version: "1",
    read: "execute",
    write: "confirm",
    destructive: "confirm",
} as const);

export type McpToolRiskLevel = "read" | "write" | "destructive";
export type McpToolExecutionDecision = "execute" | "confirm";

/**
 * 将 Tool 风险等级解析为平台执行决策。
 * 缺失或未知等级直接失败，避免发现链路外的调用绕过策略。
 */
export function resolveMcpToolExecutionDecision(risk: unknown): McpToolExecutionDecision {
    if (risk !== "read" && risk !== "write" && risk !== "destructive")
        throw new Error("MCP Tool risk is missing or unsupported by platform policy.");
    return MCP_TOOL_EXECUTION_POLICY[risk];
}
