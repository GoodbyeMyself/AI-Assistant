/** 读取当前 Run 的已校验 MCP 查询结果。 */

import { evidenceSchema } from "@assistant/evidence";
import { digestMcpResult, MCP_QUERY_EVIDENCE_ARTIFACT } from "@assistant/mcp-client-runtime";
import { ToolMessage } from "@langchain/core/messages";

/** 使用平台回执验证来源引用和脱敏后的查询结果。 */
export function readQueryResult(messages: unknown[], runId: string, referenceId: string) {
    for (const message of messages) {
        if (!ToolMessage.isInstance(message) || message.status === "error") continue;
        const artifact = message.artifact as Record<string, unknown> | undefined;
        const receipt = artifact?.[MCP_QUERY_EVIDENCE_ARTIFACT] as
            | { runId?: string; evidence?: unknown }
            | undefined;
        if (receipt?.runId !== runId) continue;
        const parsed = evidenceSchema.safeParse(receipt.evidence);
        if (!parsed.success || parsed.data.referenceId !== referenceId || !parsed.data.query)
            continue;
        // 查询回执绑定当前 Run 与脱敏结果的摘要。
        if (typeof message.content !== "string") continue;
        const result: unknown = JSON.parse(message.content.split("\n").at(-1) ?? "");
        if (digestMcpResult(result) !== parsed.data.query.resultDigest) continue;
        return { result, evidence: parsed.data };
    }
    return undefined;
}
