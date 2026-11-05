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

export class MockContextAuthorizer implements ContextAuthorizer {
    /** 开发/测试：objectId 必须在 principal 授权列表内。 */
    normalize(raw: RawHostContext, principal: VerifiedPrincipal): Promise<NormalizedContext> {
        const objectId = raw.object?.rawId;
        if (objectId !== undefined && !principal.authorizedObjectIds.includes(objectId)) {
            return Promise.reject(forbidden());
        }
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

export class ContextService {
    /** 注入平台 Context 授权器（生产为真实业务校验实现）。 */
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
