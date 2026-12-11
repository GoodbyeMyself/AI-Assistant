/** MCP 管理审批的选择规则，基于已校验归属的发现结果。 */

import type { McpSkillReview } from "@assistant/contracts";
import type { McpToolCandidate } from "@assistant/mcp-client-runtime";
import { invalidConnectionConfiguration as invalid } from "./connection-configuration.js";
import type { HttpMcpServer } from "./http-management.js";

/** Skill 依赖的 Tool 须已全部以 read 风险级别批准，否则列入 blockedNames。 */
export function blockedSkills(review: McpSkillReview, config: HttpMcpServer) {
    return review.skills
        .filter((skill) =>
            skill.tools.some(
                (name) =>
                    !config.approvals.some(
                        (tool) => tool.toolName === name && tool.riskLevel === "read",
                    ),
            ),
        )
        .map((skill) => skill.name);
}

/** 校验 Skill 选择属于本次发现，且依赖工具已按只读批准。 */
export function selectSkillNames(
    skillNames: readonly string[],
    review: McpSkillReview,
    config: HttpMcpServer,
) {
    const names = new Set(skillNames);
    const blocked = new Set(blockedSkills(review, config));
    const approval = config.skillApproval;
    // 同摘要下可保留暂不可用的既有批准，新增批准仍须满足只读工具依赖。
    const isRetained = (name: string) =>
        approval?.catalogDigest === review.catalogDigest &&
        (approval.skillNames === undefined || approval.skillNames.includes(name));
    if (
        names.size !== skillNames.length ||
        skillNames.some(
            (name) =>
                (blocked.has(name) && !isRetained(name)) ||
                !review.skills.some((skill) => skill.name === name),
        )
    )
        throw invalid("只能批准本次发现且只读工具依赖已批准的 Skills。");
    return names;
}

/** 按发现顺序选择工具，拒绝重复名称和不属于该快照的工具。 */
export function selectTools(toolNames: readonly string[], candidates: readonly McpToolCandidate[]) {
    const names = new Set(toolNames);
    const tools = candidates.filter((t) => names.has(t.name));
    if (tools.length !== names.size || names.size !== toolNames.length)
        throw invalid("只能批准本次发现的工具。");
    return tools;
}
