/** 查询证据模块，负责 mcp-client-runtime/src 下的实现。 */

import { createHash, randomUUID } from "node:crypto";
import type { ApprovedMcpTool } from "./tool-discovery.js";
import { SENSITIVE_POLICY_VERSION } from "@assistant/contracts";

export const MCP_QUERY_EVIDENCE_ARTIFACT = "com.deep-agents.platform/query-evidence";

/** 计算摘要：MCP结果。 */
export const digestMcpResult = (result: unknown): string =>
    createHash("sha256").update(JSON.stringify(result)).digest("hex");

/** Generated from the authenticated tool return, never from model-written citations. */
export function createMcpQueryEvidence(
    tool: ApprovedMcpTool,
    input: Record<string, unknown>,
    result: unknown,
) {
    if (Buffer.byteLength(JSON.stringify(input), "utf8") > 16384)
        throw new Error("Query arguments exceed the evidence record limit.");
    const id = randomUUID();
    return {
        id,
        referenceId: `mcp_${id}`,
        collectedAt: new Date().toISOString(),
        source: { type: "service", id: tool.serverId, title: `${tool.serverId} · ${tool.name}` },
        methodology:
            "平台记录的已批准 MCP 查询；来源记录用于核对接口事实，不代表模型分析已被证明。",
        query: {
            serverId: tool.serverId,
            toolName: tool.name,
            schemaDigest: tool.schemaDigest,
            arguments: structuredClone(input),
            resultDigest: digestMcpResult(result),
            sensitivePolicyVersion: SENSITIVE_POLICY_VERSION,
        },
    };
}
