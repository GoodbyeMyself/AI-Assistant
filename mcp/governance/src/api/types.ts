/**
 * 微服务集成层内部类型（不进入 MCP Tool 参数）。
 * 接真实系统时与 OpenAPI / 内部 DTO 对齐。
 */
export interface GovernanceRequestContext {
    readonly subjectId: string;
    readonly tenantId: string;
    /** 转发到 Governance 统一网关的 Bearer（来自平台委托 Token，禁止暴露给 Tool 参数）。 */
    readonly gatewayAccessToken: string;
    /** 允许转发的自定义 HTTP 头（如 X-Product-A-*）。 */
    readonly forwardHeaders: Readonly<Record<string, string>>;
}
