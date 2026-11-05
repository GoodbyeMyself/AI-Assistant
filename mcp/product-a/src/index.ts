/** 导出 Product A MCP 包对外 API（Server 工厂与平台治理元数据）。 */

export { createProductAMcpServer } from "./server.js";
export { PLATFORM_GOVERNANCE_META_KEY, productAGovernanceMetadata } from "./mcp/governance.js";
