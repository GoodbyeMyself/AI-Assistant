/** 只读 MCP 查询的 Evidence 记录与结果摘要，供引用追溯而非授权证明。 */

import { createHash, randomUUID } from "node:crypto";
import type { ApprovedMcpTool } from "./tool-discovery.js";
import { SENSITIVE_POLICY_VERSION } from "@assistant/contracts";

/** LangChain Tool 返回 artifact 中挂载查询 Evidence 的键名。 */
export const MCP_QUERY_EVIDENCE_ARTIFACT = "com.deep-agents.platform/query-evidence";

/** 对 MCP structured 结果做 SHA-256，写入 Evidence 供后续核对是否被篡改。 */
export const digestMcpResult = (result: unknown): string =>
    createHash("sha256").update(JSON.stringify(result)).digest("hex");

/**
 * 基于已认证 Tool 返回构造查询 Evidence；引用 ID 由平台生成，不采纳模型自写 citation。
 */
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
