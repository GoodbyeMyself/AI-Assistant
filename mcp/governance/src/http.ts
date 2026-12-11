/**
 * 生产向入口：MCP Streamable HTTP（SDK `createMcpHandler`）。
 * 本地开发可设 `GOVERNANCE_MCP_REQUIRE_AUTH=false` 跳过 Bearer（勿用于生产）。
 */
import { readGovernanceHttpServerConfig } from "./http/config.js";
import { createGovernanceMcpHttpHandler } from "./http/create-handler.js";
import { startGovernanceMcpNodeHttpServer } from "./http/node-server.js";

const config = readGovernanceHttpServerConfig();
const { fetch, close } = createGovernanceMcpHttpHandler(config.allowedHostnames);

startGovernanceMcpNodeHttpServer({ fetch, close }, config);
