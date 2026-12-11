/** 会话、Run、事件流与来源重查 HTTP 路由。 */
import type { VerifiedPrincipal } from "@assistant/context";
import type { ApiHandlerOptions } from "./api-options.js";
import { body, json } from "./http-support.js";
import { ServiceError } from "../shared/errors.js";
import {
    sessionPageQuerySchema,
    getAgUiEventCursor,
    type AgUiEvent,
    type AssistantEvent,
} from "@assistant/contracts";
import { createAgUiEventStream } from "./ag-ui-events.js";
import { eventStreamResponse, sseFrame } from "./http-support.js";

/** 处理匹配的功能请求；未匹配时交回入口，异常由入口统一转换。 */
export async function handleSessionCollection(
    request: Request,
    url: URL,
    principal: VerifiedPrincipal,
    options: ApiHandlerOptions,
): Promise<Response | undefined> {
    if (url.pathname === "/api/v1/sessions" && request.method === "POST")
        return json(await options.service.createSession(await body(request), principal), 201);
    if (url.pathname === "/api/v1/sessions" && request.method === "GET")
        return json({ items: await options.service.store.listSessions(principal, true) });
    if (url.pathname === "/api/v1/sessions/page" && request.method === "GET") {
        const query = sessionPageQuerySchema.safeParse(Object.fromEntries(url.searchParams));
        if (!query.success)
            throw new ServiceError(
                "INVALID_SESSION_PAGE",
                "Invalid session pagination parameters.",
                400,
            );
        return json(
            await options.service.store.listSessionPage(
                principal,
                {
                    limit: query.data.limit,
                    ...(query.data.before === undefined ? {} : { before: query.data.before }),
                },
                true,
            ),
        );
    }
    return undefined;
}

/** 处理会话资源与运行控制，SSE 在校验归属后建立。 */
export async function handleSessionRuns(
    request: Request,
    url: URL,
    principal: VerifiedPrincipal,
    options: ApiHandlerOptions,
): Promise<Response | undefined> {
    const sessionMatch = url.pathname.match(/^\/api\/v1\/sessions\/([0-9a-f-]+)$/i);
    if (sessionMatch?.[1] !== undefined) {
        const id = sessionMatch[1];
        if (request.method === "GET")
            return json(await options.service.store.requireSession(id, principal));
        if (request.method === "PATCH")
            return json(await options.service.patchSession(id, await body(request), principal));
        if (request.method === "DELETE") {
            await options.service.store.deleteSession(id, principal);
            return new Response(null, { status: 204 });
        }
    }
    const usageMatch = url.pathname.match(/^\/api\/v1\/sessions\/([0-9a-f-]+)\/context-usage$/i);
    if (usageMatch?.[1] && request.method === "GET" && options.service.contextUsage)
        return json(await options.service.contextUsage(usageMatch[1], principal), 200, {
            "cache-control": "no-store",
        });

    const messagesMatch = url.pathname.match(/^\/api\/v1\/sessions\/([0-9a-f-]+)\/messages$/i);
    if (messagesMatch?.[1] !== undefined && request.method === "GET") {
        const sessionId = messagesMatch[1];
        const paginated = url.searchParams.has("limit") || url.searchParams.has("before");
        const query = sessionPageQuerySchema.safeParse(
            paginated ? Object.fromEntries(url.searchParams) : {},
        );
        if (!query.success)
            throw new ServiceError(
                "INVALID_SESSION_PAGE",
                "Invalid message pagination parameters.",
                400,
            );
        const before = query.data.before;
        const history = paginated
            ? await options.service.store.listMessagePage(sessionId, principal, {
                  limit: query.data.limit,
                  ...(before === undefined ? {} : { before }),
              })
            : { items: await options.service.store.listMessages(sessionId, principal) };
        return json({
            ...history,
            pendingInterrupts: (before === undefined
                ? await options.service.store.listPendingInterrupts(sessionId, principal)
                : []
            ).map((interrupt) => ({
                id: interrupt.id,
                runId: interrupt.runId,
                reason: interrupt.reason,
                ...(interrupt.toolCallId === undefined ? {} : { toolCallId: interrupt.toolCallId }),
                ...(interrupt.message === undefined ? {} : { message: interrupt.message }),
                ...(interrupt.expiresAt === undefined ? {} : { expiresAt: interrupt.expiresAt }),
                ...(interrupt.form === undefined ? {} : { form: interrupt.form }),
            })),
        });
    }
    const createRunMatch = url.pathname.match(/^\/api\/v1\/sessions\/([0-9a-f-]+)\/runs$/i);
    if (createRunMatch?.[1] !== undefined && request.method === "POST") {
        const run = await options.service.createRun(
            createRunMatch[1],
            await body(request),
            principal,
        );
        return json(
            {
                runId: run.id,
                sessionId: run.sessionId,
                status: run.status,
                eventsUrl: `/api/v1/runs/${run.id}/events`,
                agUiEventsUrl: `/api/v1/runs/${run.id}/ag-ui/events`,
            },
            202,
        );
    }
    const runMatch = url.pathname.match(/^\/api\/v1\/runs\/([0-9a-f-]+)$/i);
    if (runMatch?.[1] !== undefined && request.method === "GET")
        return json(await options.service.store.requireRun(runMatch[1], principal));
    const eventsMatch = url.pathname.match(/^\/api\/v1\/runs\/([0-9a-f-]+)\/events$/i);
    if (eventsMatch?.[1] !== undefined && request.method === "GET") {
        const cursor =
            request.headers.get("last-event-id") ?? url.searchParams.get("cursor") ?? undefined;
        await options.service.store.listEvents(eventsMatch[1], principal, cursor);
        const events = options.service.store.streamEvents(eventsMatch[1], principal, cursor);
        return eventStreamResponse(events, (event: AssistantEvent) =>
            sseFrame(event.eventId, event.type, event),
        );
    }
    const agUiEventsMatch = url.pathname.match(/^\/api\/v1\/runs\/([0-9a-f-]+)\/ag-ui\/events$/i);
    if (agUiEventsMatch?.[1] !== undefined && request.method === "GET") {
        const cursor =
            request.headers.get("last-event-id") ?? url.searchParams.get("cursor") ?? undefined;
        const events = await createAgUiEventStream(
            options.service.store,
            agUiEventsMatch[1],
            principal,
            cursor,
        );
        return eventStreamResponse(events, (event: AgUiEvent) =>
            sseFrame(getAgUiEventCursor(event), event.type, event),
        );
    }
    const cancelMatch = url.pathname.match(/^\/api\/v1\/runs\/([0-9a-f-]+)\/cancel$/i);
    if (cancelMatch?.[1] !== undefined && request.method === "POST") {
        await options.service.runner.cancel(cancelMatch[1], principal);
        return json({ status: "cancelled" }, 202);
    }
    const resumeMatch = url.pathname.match(/^\/api\/v1\/runs\/([0-9a-f-]+)\/resume$/i);
    if (resumeMatch?.[1] !== undefined && request.method === "POST") {
        const run = await options.service.resumeRun(resumeMatch[1], await body(request), principal);
        return json(
            {
                runId: run.id,
                sessionId: run.sessionId,
                status: run.status,
                eventsUrl: `/api/v1/runs/${run.id}/events`,
                agUiEventsUrl: `/api/v1/runs/${run.id}/ag-ui/events`,
            },
            202,
        );
    }
    const evidenceMatch = url.pathname.match(/^\/api\/v1\/evidence\/(.+)$/);
    if (evidenceMatch?.[1] !== undefined && request.method === "GET")
        return json(
            await options.service.resolveEvidence(decodeURIComponent(evidenceMatch[1]), principal),
        );
    return undefined;
}
