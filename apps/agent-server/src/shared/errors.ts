/** HTTP API 与内部模块共用的业务错误类型。 */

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

/** 404 资源不存在。 */
export const notFound = () => new ServiceError("NOT_FOUND", "Resource not found.", 404);

/** 403 无访问权限。 */
export const forbidden = () => new ServiceError("FORBIDDEN", "Access denied.", 403);
