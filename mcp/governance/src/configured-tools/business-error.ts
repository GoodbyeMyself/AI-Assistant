/**
 * 经审查的业务错误边界：仅允许固定文案离开 MCP Tool 错误响应。
 */

/** 数据源仍被元数据任务引用时，映射上游 409 为平台可展示的拒绝。 */
export class GovernanceBusinessRejection extends Error {
    readonly publicError = {
        code: "DATA_SOURCE_IN_USE",
        message: "数据源被元数据任务引用，请先解除关联后再删除。",
    };

    constructor() {
        super("Data source is in use.");
        this.name = "GovernanceBusinessRejection";
    }
}

/** 识别 `delete_data_source` 的特定 409 响应并抛出 GovernanceBusinessRejection。 */
export function classifyBusinessRejection(
    tool: string | undefined,
    status: number,
    body: unknown,
): void {
    if (tool !== "delete_data_source" || status !== 409 || !body || typeof body !== "object") {
        return;
    }

    const value = body as Record<string, unknown>;

    if (
        value["success"] === false &&
        typeof value["message"] === "string" &&
        /^Data source is referenced by metadata collection tasks: \d+$/.test(value["message"])
    ) {
        throw new GovernanceBusinessRejection();
    }
}
