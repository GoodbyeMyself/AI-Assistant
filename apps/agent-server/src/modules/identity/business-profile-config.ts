/** 无角色映射的业务身份配置；不兼容旧业务角色配置或从其派生平台权限。 */

import { z } from "zod";

export const unsupportedBusinessRoleFields = [
    "rolePath",
    "adminRoles",
    "traceArchiveRoles",
    "traceAlertRoles",
    "traceKeyRoles",
    "traceContentRoles",
    "traceExportRoles",
    "traceRetentionRoles",
] as const;

export const businessProfileConfigSchema = z
    .object({
        configVersion: z.literal(2).default(2),
        endpoint: z.string().url(),
        allowedOrigin: z.string().url(),
        cookieName: z.string().regex(/^[A-Za-z0-9_]+$/),
        tenantId: z.string().min(1).max(100),
        localHttp: z.boolean().default(false),
        idPath: z.string(),
        displayNamePath: z.string(),
        statusPath: z.string(),
        activeStatus: z.string(),
        browserOrigins: z.array(z.string().url()).default([]),
    })
    .strict();
