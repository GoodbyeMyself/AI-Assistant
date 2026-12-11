/** HTTP 入口：按原顺序分派功能路由，统一身份、限流、安全响应与错误。 */
import { randomUUID } from "node:crypto";
import {
    apiErrorSchema,
    openApiDocument,
    getAgUiEventCursor,
    type AgUiEvent,
} from "@assistant/contracts";
import type { ApiHandlerOptions } from "./api-options.js";
import {
    body,
    json,
    sseFrame,
    eventStreamResponse,
    FixedWindowRateLimiter,
} from "./http-support.js";
import { ServiceError } from "../shared/errors.js";
import { createAgUiRun } from "./ag-ui-run.js";
import { handlePublicAuth } from "./auth-routes.js";
import { handleTraceRoutes } from "./trace-routes.js";
import { handleAttachmentRoutes } from "./attachment-routes.js";
import { handleMcpRoutes } from "./mcp-routes.js";
import { handleSessionCollection, handleSessionRuns } from "./session-routes.js";
import { handleModelRoutes } from "./model-routes.js";
import { handleMemoryRoutes } from "./memory-routes.js";
import { handleIntegrationRoutes } from "./integration-routes.js";

export { FixedWindowRateLimiter } from "./http-support.js";

/** 创建统一鉴权、限流与错误处理的 HTTP 入口。 */
export function createApiHandler(options: ApiHandlerOptions) {
    const limiter = options.rateLimiter ?? new FixedWindowRateLimiter();
    return async (request: Request): Promise<Response> => {
        const traceId = randomUUID();
        try {
            const url = new URL(request.url);
            if (request.method === "GET" && url.pathname === "/api/v1/openapi.json")
                return json(openApiDocument);
            if (!url.pathname.startsWith("/api/v1/"))
                throw new ServiceError("NOT_FOUND", "Resource not found.", 404);
            const handlePublicAuthResponse = await handlePublicAuth(request, url, options, limiter);
            if (handlePublicAuthResponse) return handlePublicAuthResponse;
            const principal = await options.identity.authenticate(
                request.headers.get("authorization"),
                request,
            );
            if (
                !(
                    request.method === "POST" &&
                    /^\/api\/v1\/runs\/[0-9a-f-]+\/cancel$/i.test(url.pathname)
                ) &&
                !limiter.check(JSON.stringify([principal.tenantId, principal.id]))
            )
                throw new ServiceError("RATE_LIMITED", "Too many requests.", 429);

            const memoryResponse = await handleMemoryRoutes(
                request,
                url,
                principal,
                options.memory,
            );
            if (memoryResponse) return memoryResponse;

            if (url.pathname === "/api/v1/me/expression-preferences") {
                if (!options.preferences)
                    throw new ServiceError("PREFERENCES_UNAVAILABLE", "偏好服务不可用。", 503);
                if (request.method === "GET")
                    return json(await options.preferences.read(principal));
                if (request.method === "PUT")
                    return json(await options.preferences.save(principal, await body(request)));
                if (request.method === "DELETE") {
                    await options.preferences.remove(principal);
                    return new Response(null, { status: 204 });
                }
            }

            if (url.pathname === "/api/v1/security/configuration" && options.security) {
                if (request.method === "GET")
                    return json(await options.security.configuration(principal), 200, {
                        "cache-control": "no-store",
                    });
                if (request.method === "PUT")
                    return json(await options.security.save(await body(request), principal), 200, {
                        "cache-control": "no-store",
                    });
            }
            if (
                url.pathname === "/api/v1/security/status" &&
                request.method === "GET" &&
                options.security
            )
                return json(await options.security.status(principal), 200, {
                    "cache-control": "no-store",
                });
            const handleTraceRoutesResponse = await handleTraceRoutes(
                request,
                url,
                principal,
                options,
            );
            if (handleTraceRoutesResponse) return handleTraceRoutesResponse;
            const handleAttachmentRoutesResponse = await handleAttachmentRoutes(
                request,
                url,
                principal,
                options,
            );
            if (handleAttachmentRoutesResponse) return handleAttachmentRoutesResponse;
            if (
                url.pathname === "/api/v1/usage/tokens" &&
                request.method === "GET" &&
                options.usage
            ) {
                for (const key of url.searchParams.keys())
                    if (url.searchParams.getAll(key).length !== 1)
                        throw new ServiceError("INVALID_INPUT", "统计参数不能重复。", 400);
                return json(
                    await options.usage.report(Object.fromEntries(url.searchParams), principal),
                    200,
                    { "cache-control": "no-store" },
                );
            }
            const handleMcpRoutesResponse = await handleMcpRoutes(request, url, principal, options);
            if (handleMcpRoutesResponse) return handleMcpRoutesResponse;
            if (url.pathname === "/api/v1/identity" && request.method === "GET")
                return json(
                    {
                        id: principal.id,
                        displayName: principal.displayName,
                        isAdmin: principal.permissionScopes.includes("platform:admin"),
                    },
                    200,
                    { "cache-control": "no-store" },
                );

            if (url.pathname === "/api/v1/context/snapshots" && request.method === "POST") {
                const mode =
                    request.headers.get("x-assistant-mode") === "standalone"
                        ? "standalone"
                        : "assistant";
                const snapshot = await options.service.createSnapshot(
                    await body(request),
                    mode,
                    principal,
                );
                return json(
                    { id: snapshot.id, version: snapshot.version, capturedAt: snapshot.capturedAt },
                    201,
                );
            }
            if (url.pathname === "/api/v1/ag-ui" && request.method === "POST") {
                const run = await createAgUiRun(options.service, principal, await body(request));
                return eventStreamResponse(
                    run.events,
                    (event: AgUiEvent) => sseFrame(getAgUiEventCursor(event), event.type, event),
                    () => options.service.runner.cancel(run.runId, principal),
                );
            }
            if (url.pathname === "/api/v1/embed/tickets" && request.method === "POST") {
                if (options.embedTickets === undefined)
                    throw new ServiceError("NOT_FOUND", "Resource not found.", 404);
                const payload = await body(request);
                const targetOrigin =
                    typeof payload === "object" && payload !== null && "targetOrigin" in payload
                        ? (payload as { targetOrigin?: unknown }).targetOrigin
                        : undefined;
                if (typeof targetOrigin !== "string")
                    throw new ServiceError("INVALID_ORIGIN", "Target origin is required.", 400);
                return json(options.embedTickets.create(principal, targetOrigin), 201, {
                    "cache-control": "no-store",
                });
            }
            if (
                url.pathname === "/api/v1/embed/web-tickets" &&
                request.method === "POST" &&
                options.hostHandoff
            ) {
                const input = await body(request);
                if (
                    !input ||
                    typeof input !== "object" ||
                    !("targetOrigin" in input) ||
                    Object.keys(input).length !== 1
                )
                    throw new ServiceError("INVALID_INPUT", "Target origin is required.", 400);
                return json(await options.hostHandoff.create(request, input.targetOrigin), 201);
            }
            const handleSessionCollectionResponse = await handleSessionCollection(
                request,
                url,
                principal,
                options,
            );
            if (handleSessionCollectionResponse) return handleSessionCollectionResponse;
            const handleModelRoutesResponse = await handleModelRoutes(
                request,
                url,
                principal,
                options,
            );
            if (handleModelRoutesResponse) return handleModelRoutesResponse;
            const integration = await handleIntegrationRoutes(request, url, principal, options);
            if (integration) return integration;
            if (url.pathname === "/api/v1/mcp/servers" && request.method === "GET") {
                if (!principal.permissionScopes.includes("platform:admin"))
                    throw new ServiceError("FORBIDDEN", "Access denied.", 403);
                return json({ items: options.service.runtimeInfo.mcpServers });
            }
            if (url.pathname === "/api/v1/mcp/tools" && request.method === "GET")
                return json({ items: options.service.runtimeInfo.mcpTools });
            if (url.pathname === "/api/v1/platform/extensions" && request.method === "GET") {
                if (!principal.permissionScopes.includes("platform:admin"))
                    throw new ServiceError("FORBIDDEN", "Access denied.", 403);
                return json({ items: options.service.runtimeInfo.platformExtensions });
            }

            const sessionResponse = await handleSessionRuns(request, url, principal, options);
            if (sessionResponse) return sessionResponse;
            throw new ServiceError("NOT_FOUND", "Resource not found.", 404);
        } catch (error) {
            const safe =
                error instanceof ServiceError
                    ? error
                    : new ServiceError("INTERNAL_ERROR", "An internal error occurred.", 500);
            return json(
                apiErrorSchema.parse({ code: safe.code, message: safe.message, traceId }),
                safe.status,
                safe.status === 429
                    ? { "retry-after": "60", "cache-control": "no-store" }
                    : { "cache-control": "no-store" },
            );
        }
    };
}
