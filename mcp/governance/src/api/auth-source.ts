/**
 * 单次 MCP Tool 调用的可信认证来源类型定义。
 *
 * - Streamable HTTP：`authInfo` 由 `http/verify-bearer` 解析 Bearer 后，经 `handler.fetch` 传入；
 *   `request` 为原始 Web Request，用于提取可转发的自定义头。
 * - stdio：通常无 HTTP 层认证，业务 Tool 执行路径会拒绝缺少 authInfo 的调用。
 *
 * 从 `mcp/auth-context` 构造，再传入配置化工具执行器。
 */

import type { AuthInfo } from "@modelcontextprotocol/server";

export interface GovernanceAuthSource {
    /** MCP 请求取消信号，须向下传递到 `fetch` 与微服务 client。 */
    readonly signal: AbortSignal;
    /** 可选幂等键，仅用于去重，不构成业务授权。 */
    readonly writeKey?: unknown;
    /** 平台派发关联值，仅用于审计，不构成授权。 */
    readonly auditCallRef?: unknown;
    /** SDK 校验后的访问令牌；`token` 字段即转发统一网关的 Bearer。 */
    readonly authInfo?: AuthInfo;
    readonly request?: Request;
}
