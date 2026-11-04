/** 错误模块，负责 src/client 下的实现。 */

export class AssistantApiError extends Error {
    /** 初始化实例依赖与状态。 */
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly traceId?: string,
    ) {
        super(message);
    }
}
