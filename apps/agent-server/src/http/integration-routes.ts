/** 集成目录管理与内网回调使用现有平台身份。 */
import type { VerifiedPrincipal } from "@assistant/context";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ServiceError } from "../shared/errors.js";
import type { ApiHandlerOptions } from "./api-options.js";
import { body, json } from "./http-support.js";

const slug = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const changeSchema = z.strictObject({
    id: slug,
    kind: z.enum(["tool", "extension"]),
    action: z.enum(["install", "upgrade", "uninstall"]),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    revision: z.number().int().nonnegative(),
});
const actionChangeSchema = changeSchema.extend({
    kind: z.literal("tool"),
    action: z.literal("configure-action"),
    actionId: slug,
    enabled: z.boolean(),
});
const callbackSchema = z.strictObject({
    sessionId: z.string().uuid(),
    contextSnapshotId: z.string().uuid(),
    clientRequestId: z.string().trim().min(1).max(180),
    text: z.string().trim().min(1).max(8000),
});

/** 校验平台权限及回调绑定后才调用独立运行服务。 */
export async function handleIntegrationRoutes(
    request: Request,
    url: URL,
    principal: VerifiedPrincipal,
    options: ApiHandlerOptions,
) {
    const client = options.integrations;
    if (url.pathname === "/api/v1/integrations") {
        if (!principal.permissionScopes.includes("platform:admin"))
            throw new ServiceError("FORBIDDEN", "仅平台管理员可管理集成。", 403);
        if (request.method === "GET")
            return json(
                client
                    ? await client.catalog()
                    : { configured: false, revision: 0, installed: [], available: [] },
                200,
                { "cache-control": "no-store" },
            );
        if (request.method !== "POST") return undefined;
        if (!client)
            throw new ServiceError("INTEGRATIONS_UNAVAILABLE", "尚未配置集成运行服务。", 503);
        const parsed = z.union([changeSchema, actionChangeSchema]).safeParse(await body(request));
        if (!parsed.success) throw new ServiceError("INVALID_INPUT", "集成操作参数无效。", 400);
        return json(
            await client.change(parsed.data, JSON.stringify([principal.tenantId, principal.id])),
        );
    }
    const callback = /^\/api\/v1\/integrations\/extensions\/([a-z][a-z0-9-]{0,39})\/callback$/.exec(
        url.pathname,
    );
    if (!callback || request.method !== "POST") return undefined;
    if (!client?.callbackEnabled) return undefined;
    const parsed = callbackSchema.safeParse(await body(request));
    if (!parsed.success) throw new ServiceError("INVALID_INPUT", "回调参数无效。", 400);
    const { sessionId, contextSnapshotId, clientRequestId, text } = parsed.data;
    await options.service.store.requireSession(sessionId, principal);
    const id = callback[1]!;
    const message = await client.callback(id, text, request.signal);
    const key =
        "extension-" +
        createHash("sha256")
            .update(JSON.stringify([id, clientRequestId]))
            .digest("hex");
    const run = await options.service.createRun(
        sessionId,
        { message, contextSnapshotId, clientRequestId: key },
        principal,
    );
    return json({ id: run.id }, 202);
}
