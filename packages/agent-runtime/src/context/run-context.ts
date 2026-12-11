/** 单次 Agent Run 的平台上下文 Zod 契约，供 Deep Agents contextSchema 与 MCP 读取守卫校验主体信息。 */

import { z } from "zod";

/** 运行期注入的执行上下文；可选字段缺失时部分治理中间件会跳过严格校验。 */
export const runContextSchema = z.object({
    executionContextId: z.string().min(1),
    contextSnapshotId: z.string().min(1),
    traceId: z.string().min(1).optional(),
    principalId: z.string().min(1).optional(),
    tenantId: z.string().min(1).optional(),
    sessionId: z.string().uuid().optional(),
    runId: z.string().uuid().optional(),
    authorizationRef: z.string().min(1).optional(),
    contextObjectId: z.string().min(1).optional(),
    authorizedObjectIds: z.array(z.string().min(1)).optional(),
    permissionScopes: z.array(z.string().min(1)).optional(),
});

export type RunContext = z.infer<typeof runContextSchema>;
