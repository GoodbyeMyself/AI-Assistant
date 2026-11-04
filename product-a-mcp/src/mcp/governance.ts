/** governance 模块；所属目录：product-a-mcp/src/mcp。 */

export const PLATFORM_GOVERNANCE_META_KEY = "com.deep-agents.platform/governance";

/** 主平台读取此 _meta 做 Tool 批准与风险分级，不包含业务 capabilityId。 */
export const productAGovernanceMetadata = Object.freeze({
    protocolVersion: "1",
    riskLevel: "read",
});
