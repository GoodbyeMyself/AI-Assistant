/**
 * 平台 Context 契约：宿主上报形状、服务端归一化结果、Run 快照与可信执行关联。
 * 仅含 Zod Schema 与类型，不含身份建立或归一化实现；用户与权限字段不得由宿主自行写入。
 */

import { z } from "zod";

/** 短文本字段通用约束，用于路由、标题、标识等可展示字符串的上限与去空白。 */
const shortText = z.string().trim().min(1).max(300);

/**
 * 宿主可声明的页面内动作描述。
 * target 采用小写分段标识符，便于与宿主 SDK 约定稳定动作名；strict 拒绝未声明字段。
 */
const hostActionDescriptorSchema = z
    .object({
        target: z
            .string()
            .trim()
            .min(3)
            .max(120)
            .regex(/^[a-z][a-z0-9]*(?:[._:-][a-z0-9]+)*$/),
        label: z.string().trim().min(1).max(80),
    })
    .strict();

/**
 * 宿主 SDK 上报的原始页面上下文。
 * strip 丢弃顶层未知键，避免宿主扩展字段进入后续链路；仍不可作为身份或权限依据。
 */
export const rawHostContextSchema = z
    .object({
        page: z
            .object({
                route: shortText.optional(),
                title: shortText.optional(),
                type: shortText.optional(),
            })
            .optional(),
        object: z
            .object({
                type: shortText.optional(),
                rawId: shortText.optional(),
                name: shortText.optional(),
            })
            .optional(),
        business: z
            .object({ domain: shortText.optional(), module: shortText.optional() })
            .optional(),
        hostActions: z.array(hostActionDescriptorSchema).max(20).optional(),
        metadata: z
            .record(z.string().max(64), z.union([z.string().max(500), z.number(), z.boolean()]))
            .optional(),
    })
    .strip();

/**
 * 经服务端 ContextAuthorizer 归一化后的上下文。
 * user 与 permissions 仅由已认证主体填充；object.id 由 rawId 映射，不由宿主直接上报。
 */
export const normalizedContextSchema = z.object({
    user: z.object({ id: shortText, displayName: shortText.optional() }),
    permissions: z.object({ scopes: z.array(shortText).max(100) }),
    page: z
        .object({ type: shortText, route: shortText.optional(), title: shortText.optional() })
        .optional(),
    object: z.object({ type: shortText, id: shortText, name: shortText.optional() }).optional(),
    business: z.object({ domain: shortText, module: shortText.optional() }).optional(),
    hostActions: z.array(hostActionDescriptorSchema).max(20).optional(),
});

/**
 * Run 创建时固定的上下文快照。
 * version 为字面量 1，便于后续契约演进时区分存储格式；capturedAt 带时区偏移的 ISO 时间。
 */
export const contextSnapshotSchema = z.object({
    id: z.string().uuid(),
    version: z.literal(1),
    ownerId: shortText,
    tenantId: shortText,
    mode: z.enum(["assistant", "standalone"]),
    capturedAt: z.iso.datetime({ offset: true }),
    context: normalizedContextSchema,
});

/**
 * 服务端 Run 执行链路上的可信关联上下文。
 * 与会话、追踪及 authorizationRef 绑定，供审计与 MCP 调用恢复主体，不得整包注入 Prompt。
 */
export const trustedExecutionContextSchema = z.object({
    id: z.string().uuid(),
    sessionId: z.string().uuid(),
    runId: z.string().uuid(),
    traceId: z.string().uuid(),
    authenticatedUserId: shortText,
    tenantId: shortText,
    contextSnapshotId: z.string().uuid(),
    authorizationRef: shortText,
});

export type RawHostContext = z.infer<typeof rawHostContextSchema>;
export type NormalizedContext = z.infer<typeof normalizedContextSchema>;
export type ContextSnapshot = z.infer<typeof contextSnapshotSchema>;
export type TrustedExecutionContext = z.infer<typeof trustedExecutionContextSchema>;

/** 由服务端身份系统建立的可信主体，含权限范围与可访问对象列表及授权引用。 */
export interface VerifiedPrincipal {
    readonly id: string;
    readonly displayName: string;
    readonly tenantId: string;
    readonly permissionScopes: readonly string[];
    readonly authorizedObjectIds: readonly string[];
    readonly authorizationRef: string;
}

/**
 * 宿主原始上下文归一化契约，由应用层实现。
 * 负责将 RawHostContext 与 VerifiedPrincipal 合并为 NormalizedContext，并执行业务侧对象授权等规则。
 */
export interface ContextAuthorizer {
    normalize(raw: RawHostContext, principal: VerifiedPrincipal): Promise<NormalizedContext>;
}
