/** 向主平台暴露 Tool 治理元数据（风险分级与协议版本，不含业务 capabilityId）。 */

export const PLATFORM_GOVERNANCE_META_KEY = "com.deep-agents.platform/governance";

/** 主平台读取此 _meta 做 Tool 批准与风险分级，不包含业务 capabilityId。 */
export const governanceGovernanceMetadata = Object.freeze({
    protocolVersion: "1",
    riskLevel: "read",
});
