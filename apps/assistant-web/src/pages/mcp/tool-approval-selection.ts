/** 组装完整工具批准清单；追加操作保留其他分页中仍匹配的批准。 */
import type { McpDiscoveryDto } from "@assistant/contracts";

/** 仅继承本次发现中摘要与风险均匹配的批准，不自动批准变更或新增工具。 */
export function toolApprovalNames(
    tools: McpDiscoveryDto["tools"],
    selected: readonly string[],
    mode: "add" | "replace" = "add",
): string[] {
    const known = new Set(tools.map((tool) => tool.toolName));
    if (selected.some((name) => !known.has(name)))
        throw new Error("工具列表已变化，请重新发现后选择。");
    return [
        ...new Set([
            ...(mode === "add"
                ? tools.filter((tool) => tool.approved).map((tool) => tool.toolName)
                : []),
            ...selected,
        ]),
    ];
}
