/** Only fixed, reviewed business messages may leave the MCP error boundary. */
export class ProductABusinessRejection extends Error {
    readonly publicError = {
        code: "DATA_SOURCE_IN_USE",
        message: "数据源被元数据任务引用，请先解除关联后再删除。",
    };

    /** 初始化实例依赖与状态。 */
    constructor() {
        super("Data source is in use.");
        this.name = "ProductABusinessRejection";
    }
}

/** 提供classifyBusinessRejection。 */
export function classifyBusinessRejection(
    tool: string | undefined,
    status: number,
    body: unknown,
): void {
    if (tool !== "delete_data_source" || status !== 409 || !body || typeof body !== "object")
        return;
    const value = body as Record<string, unknown>;
    if (
        value["success"] === false &&
        typeof value["message"] === "string" &&
        /^Data source is referenced by metadata collection tasks: \d+$/.test(value["message"])
    )
        throw new ProductABusinessRejection();
}
