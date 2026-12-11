/** 宿主页面 Context 校验与 Run 快照创建。 */

import {
    rawHostContextSchema,
    type ContextAuthorizer,
    type ContextSnapshot,
    type NormalizedContext,
    type RawHostContext,
    type VerifiedPrincipal,
} from "@assistant/context";
import { randomUUID } from "node:crypto";

import { forbidden, ServiceError } from "../../shared/errors.js";

/** 生产上下文仅保留可信主体已获授权的对象。 */
export class PlatformContextAuthorizer implements ContextAuthorizer {
    /** 丢弃未授权对象提示，允许有效页面继续创建快照。 */
    normalize(raw: RawHostContext, principal: VerifiedPrincipal): Promise<NormalizedContext> {
        const rawId = raw.object?.rawId;
        const objectId =
            rawId !== undefined && principal.authorizedObjectIds.includes(rawId)
                ? rawId
                : undefined;
        return Promise.resolve({
            user: { id: principal.id, displayName: principal.displayName },
            permissions: { scopes: [...principal.permissionScopes] },
            ...(raw.page?.type === undefined
                ? {}
                : {
                      page: {
                          type: raw.page.type,
                          ...(raw.page.route === undefined ? {} : { route: raw.page.route }),
                          ...(raw.page.title === undefined ? {} : { title: raw.page.title }),
                      },
                  }),
            ...(raw.object?.type === undefined || objectId === undefined
                ? {}
                : {
                      object: {
                          type: raw.object.type,
                          id: objectId,
                          ...(raw.object.name === undefined ? {} : { name: raw.object.name }),
                      },
                  }),
            ...(raw.business?.domain === undefined
                ? {}
                : {
                      business: {
                          domain: raw.business.domain,
                          ...(raw.business.module === undefined
                              ? {}
                              : { module: raw.business.module }),
                      },
                  }),
            ...(raw.hostActions === undefined
                ? {}
                : { hostActions: raw.hostActions.map((action) => ({ ...action })) }),
        });
    }
}

/** 测试授权器保留未授权对象直接拒绝的行为。 */
export class MockContextAuthorizer extends PlatformContextAuthorizer {
    /** 验证严格对象授权路径，复用平台归一化。 */
    override normalize(
        raw: RawHostContext,
        principal: VerifiedPrincipal,
    ): Promise<NormalizedContext> {
        const objectId = raw.object?.rawId;
        if (objectId !== undefined && !principal.authorizedObjectIds.includes(objectId)) {
            return Promise.reject(forbidden());
        }
        return super.normalize(raw, principal);
    }
}

export class ContextService {
    /** 注入 Context 授权器，业务访问仍由 MCP 和原系统鉴权。 */
    constructor(private readonly authorizer: ContextAuthorizer) {}

    /** 校验宿主上报并生成带 owner/tenant 的 Context 快照。 */
    async create(
        body: unknown,
        mode: "assistant" | "standalone",
        principal: VerifiedPrincipal,
    ): Promise<ContextSnapshot> {
        const parsed = rawHostContextSchema.safeParse(body);
        if (!parsed.success) throw new ServiceError("INVALID_INPUT", "Invalid host context.", 400);
        const context = await this.authorizer.normalize(parsed.data, principal);
        return {
            id: randomUUID(),
            version: 1,
            ownerId: principal.id,
            tenantId: principal.tenantId,
            mode,
            capturedAt: new Date().toISOString(),
            context,
        };
    }
}
