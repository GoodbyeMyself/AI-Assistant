/** 开发环境退役旧业务管理员审计接口，不提供兼容查询或匿名数据回退。 */

/** 旧入口只返回退役状态；新平台审计链路在 AUTH-102 I3/I4 实现。 */
export function handleProtectionAuditAdmin(_request: Request): Response {
    return Response.json(
        { error: "AUDIT_ENDPOINT_RETIRED", message: "旧业务审计接口已停用，请使用平台审计入口。" },
        { status: 410, headers: { "cache-control": "no-store" } },
    );
}
