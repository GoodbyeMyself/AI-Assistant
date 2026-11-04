/** 错误模块，负责 src/shared 下的实现。 */

export class ServiceError extends Error {
    /** 初始化实例依赖与状态。 */
    constructor(
        readonly code: string,
        message: string,
        readonly status: number,
    ) {
        super(message);
        this.name = "ServiceError";
    }
}

/** 提供notFound。 */
export const notFound = () => new ServiceError("NOT_FOUND", "Resource not found.", 404);

/** 提供forbidden。 */
export const forbidden = () => new ServiceError("FORBIDDEN", "Access denied.", 403);
