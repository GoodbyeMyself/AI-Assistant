/** 平台与个人模型 HTTP 路由。 */
import type { VerifiedPrincipal } from "@assistant/context";
import type { ApiHandlerOptions } from "./api-options.js";
import { body, json } from "./http-support.js";
import { ServiceError } from "../shared/errors.js";
import { ScopedModelService } from "../modules/model/scoped-model-service.js";

/** 处理匹配的功能请求；未匹配时交回入口，异常由入口统一转换。 */
export async function handleModelRoutes(
    request: Request,
    url: URL,
    principal: VerifiedPrincipal,
    options: ApiHandlerOptions,
): Promise<Response | undefined> {
    if (url.pathname === "/api/v1/models" && request.method === "GET") {
        await options.service.models?.prepare(principal);
        return json(
            options.service.models?.list(principal) ?? {
                items: options.service.runtimeInfo.models,
            },
            200,
            { "cache-control": "no-store" },
        );
    }
    const scoped = options.service.models;
    if (url.pathname === "/api/v1/models/providers" && scoped instanceof ScopedModelService) {
        if (request.method === "GET")
            return json(await scoped.providers.list(principal), 200, {
                "cache-control": "no-store",
            });
        if (request.method === "POST") {
            await scoped.providers.change(await body(request), principal, (provider) =>
                scoped.providerInUse(provider),
            );
            return new Response(null, { status: 204 });
        }
    }
    if (request.method === "POST" && scoped instanceof ScopedModelService) {
        if (url.pathname === "/api/v1/models/provider-credentials") {
            return json(await scoped.saveProviderCredential(await body(request), principal), 200, {
                "cache-control": "no-store",
            });
        }
        if (url.pathname === "/api/v1/models/personal/provider-credentials") {
            const personal = await scoped.personalFor(principal);
            return json(
                await personal.saveProviderCredential(await body(request), principal),
                200,
                {
                    "cache-control": "no-store",
                },
            );
        }
    }
    const personalMatch = url.pathname.match(
        /^\/api\/v1\/models\/personal\/configuration(?:\/([a-z0-9._-]+)(?:\/(test))?)?$/,
    );
    if (personalMatch && options.service.models instanceof ScopedModelService) {
        const models = await options.service.models.personalFor(principal);
        if (!personalMatch[1] && request.method === "GET")
            return json(models.list(principal, true));
        if (!personalMatch[1] && request.method === "POST")
            return json(await models.save(await body(request), principal), 201);
        if (personalMatch[1] && request.method === "PUT" && !personalMatch[2])
            return json(await models.save(await body(request), principal, personalMatch[1]));
        if (personalMatch[1] && personalMatch[2] === "test" && request.method === "POST")
            return json(await models.test(personalMatch[1], await body(request), principal));
        throw new ServiceError("NOT_FOUND", "Resource not found.", 404);
    }
    if (url.pathname === "/api/v1/models/configuration" && options.service.models) {
        if (request.method === "GET")
            return json(options.service.models.list(principal, true), 200, {
                "cache-control": "no-store",
            });
        if (request.method === "POST")
            return json(await options.service.models.save(await body(request), principal), 201);
    }
    const modelMatch = url.pathname.match(
        /^\/api\/v1\/models\/configuration\/([a-z0-9._-]+)(?:\/(test))?$/,
    );
    if (modelMatch && options.service.models) {
        if (request.method === "PUT" && !modelMatch[2])
            return json(
                await options.service.models.save(await body(request), principal, modelMatch[1]),
            );
        if (request.method === "POST" && modelMatch[2] === "test")
            return json(
                await options.service.models.test(modelMatch[1]!, await body(request), principal),
                200,
                { "cache-control": "no-store" },
            );
    }
    return undefined;
}
