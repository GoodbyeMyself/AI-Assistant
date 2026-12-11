/** 平台 HTTP 错误体映射为可判别的 Error 子类。 */

export class AssistantApiError extends Error {
    /** 保留 HTTP 状态、业务 code 与可选 traceId，供日志与界面分流展示。 */
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly traceId?: string,
    ) {
        super(message);
    }
}
