/** HTTP API：身份解析、Session/Run、MCP 管理与 AG-UI SSE 路由。 */

import type { ExpressionPreferencesService } from "../modules/preferences/service.js";
import { z } from "zod";
import type { ConfiguredMcpRuntime } from "../composition/mcp-bootstrap.js";
import type { RunFeedbackService } from "../modules/session/run-feedback.js";
import type { McpAccountBindings } from "../modules/mcp/accounts/service.js";
import type { PlatformAccountService } from "../modules/identity/accounts/service.js";
import type { HostHandoffService } from "../modules/identity/accounts/host-handoff.js";
import { ScopedModelService } from "../modules/model/scoped-model-service.js";
import type { SecurityService } from "../modules/security/service.js";
import { handleTraceOperations } from "./trace-operations.js";
import type { TraceOperationsService } from "../modules/traces/operations/service.js";
import type { TraceService } from "../modules/traces/service.js";
import {
    apiErrorSchema,
    sessionPageQuerySchema,
    getAgUiEventCursor,
    openApiDocument,
    type AgUiEvent,
    type AssistantEvent,
} from "@assistant/contracts";
import { randomUUID } from "node:crypto";

import type { EmbedTicketService } from "../modules/embed/embed-ticket.js";
import type { IdentityProvider } from "../modules/identity/identity.js";
import type { UsageService } from "../modules/usage/usage-service.js";
import type { AgentService } from "../modules/session/service.js";
import type { McpConnectionService } from "../modules/mcp/connection-service.js";
import { ServiceError } from "../shared/errors.js";
import { createAgUiEventStream } from "./ag-ui-events.js";
import { createAgUiRun } from "./ag-ui-run.js";

const JSON_HEADERS = {
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
};

/** 构造带安全头的 JSON Response。 */
function json(body: unknown, status = 200, headers?: Record<string, string>): Response {
    return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
}

/** 流式读取 JSON 请求体，上限 64KiB。 */
async function body(request: Request): Promise<unknown> {
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > 64 * 1024)
        throw new ServiceError("PAYLOAD_TOO_LARGE", "Request body is too large.", 413);
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = request.body?.getReader();
    try {
        while (reader) {
            const result = await reader.read();
            if (result.done) break;
            const bytes: unknown = result.value;
            if (!(bytes instanceof Uint8Array))
                throw new ServiceError("INVALID_REQUEST_BODY", "Invalid request body.", 400);
            size += bytes.byteLength;
            if (size > 64 * 1024)
                throw new ServiceError("PAYLOAD_TOO_LARGE", "Request body is too large.", 413);
            chunks.push(bytes);
        }
    } finally {
        await reader?.cancel().catch(() => undefined);
        reader?.releaseLock();
    }
    const text = Buffer.concat(chunks).toString("utf8");
    if (text.length === 0) return {};
    try {
        return JSON.parse(text) as unknown;
    } catch {
        throw new ServiceError("INVALID_JSON", "Request body must be valid JSON.", 400);
    }
}

/** 单条 SSE 帧：id、event、data 三行格式。 */
function sseFrame(eventId: string, eventType: string, data: unknown): string {
    return `id: ${eventId}\nevent: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** 将 AsyncGenerator 封装为 text/event-stream Response，取消时触发 onCancel。 */
function eventStreamResponse<T>(
    events: AsyncGenerator<T>,
    serialize: (event: T) => string,
    onCancel?: () => void | Promise<void>,
): Response {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
        /** 启动当前状态。 */
        async start(controller) {
            try {
                for await (const event of events)
                    controller.enqueue(encoder.encode(serialize(event)));
                controller.close();
            } catch (error) {
                controller.error(error);
            }
        },

        /** 取消当前状态。 */
        async cancel() {
            try {
                await onCancel?.();
            } finally {
                await events.return(undefined);
            }
        },
    });
    return new Response(stream, {
        status: 200,
        headers: {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
        },
    });
}

export class FixedWindowRateLimiter {
    readonly #counts = new Map<string, { window: number; count: number }>();

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly limit = 100,
        private readonly windowMs = 60_000,
    ) {}

    /** 检查当前状态。 */
    check(key: string): boolean {
        const window = Math.floor(Date.now() / this.windowMs);
        for (const [storedKey, value] of this.#counts)
            if (value.window !== window) this.#counts.delete(storedKey);
        if (!this.#counts.has(key) && this.#counts.size >= 10000) return false;
        const current = this.#counts.get(key);
        if (current === undefined || current.window !== window) {
            this.#counts.set(key, { window, count: 1 });
            return true;
        }
        current.count += 1;
        return current.count <= this.limit;
    }
}

/** 创建APIHandler。 */
export function createApiHandler(options: {
    preferences?: ExpressionPreferencesService;
    csvDraftRuntime?: ConfiguredMcpRuntime["preflightCsvDraft"];
    traces?: TraceService;
    runFeedback?: RunFeedbackService;
    traceOperations?: TraceOperationsService;
    usage?: UsageService;
    mcpManagement?: McpConnectionService;
    identity: IdentityProvider;
    accounts?: PlatformAccountService;
    hostHandoff?: HostHandoffService;
    mcpAccounts?: McpAccountBindings;
    service: AgentService;
    embedTickets?: EmbedTicketService;
    rateLimiter?: FixedWindowRateLimiter;
    security?: SecurityService;
}) {
    const limiter = options.rateLimiter ?? new FixedWindowRateLimiter();
    return async (request: Request): Promise<Response> => {
        const traceId = randomUUID();
        try {
            const url = new URL(request.url);
            if (request.method === "GET" && url.pathname === "/api/v1/openapi.json")
                return json(openApiDocument);
            if (!url.pathname.startsWith("/api/v1/"))
                throw new ServiceError("NOT_FOUND", "Resource not found.", 404);
            if (url.pathname === "/api/v1/auth/config" && request.method === "GET")
                return json({
                    platformAccounts: Boolean(options.accounts),
                    hostHandoff: Boolean(options.hostHandoff),
                });
            if (url.pathname.startsWith("/api/v1/auth/") && options.accounts) {
                const accounts = options.accounts;
                if (
                    url.pathname === "/api/v1/auth/host-handoff" &&
                    request.method === "POST" &&
                    options.hostHandoff
                ) {
                    accounts.assertOrigin(request, true);
                    if (!limiter.check("host-handoff"))
                        throw new ServiceError("RATE_LIMITED", "Too many requests.", 429);
                    const input = await body(request);
                    if (
                        !input ||
                        typeof input !== "object" ||
                        !("ticket" in input) ||
                        !("action" in input) ||
                        Object.keys(input).some((key) => !["ticket", "action"].includes(key))
                    )
                        throw new ServiceError("INVALID_INPUT", "Invalid handoff request.", 400);
                    if (input.action === "inspect")
                        return json(await options.hostHandoff.inspect(input.ticket, request));
                    if (
                        input.action === "exchange" ||
                        input.action === "link" ||
                        input.action === "switch"
                    )
                        return json({ ok: true }, 200, {
                            "set-cookie": await options.hostHandoff.exchange(
                                input.ticket,
                                request,
                                input.action === "link",
                                input.action === "switch",
                            ),
                        });
                    throw new ServiceError("INVALID_INPUT", "Invalid handoff action.", 400);
                }
                if (url.pathname === "/api/v1/auth/login" && request.method === "POST")
                    return json({ ok: true }, 200, {
                        "set-cookie": await accounts.login(await body(request), request),
                    });
                if (url.pathname === "/api/v1/auth/logout" && request.method === "POST")
                    return json({ ok: true }, 200, {
                        "set-cookie": await accounts.logout(request),
                    });
                const account = await accounts.authenticate(request);
                if (!limiter.check(JSON.stringify([account.tenantId, account.id])))
                    throw new ServiceError("RATE_LIMITED", "Too many requests.", 429);
                if (url.pathname === "/api/v1/auth/host-identity" && options.hostHandoff) {
                    if (request.method === "GET")
                        return json(await options.hostHandoff.list(account));
                    if (request.method === "DELETE")
                        return json(await options.hostHandoff.unlink(account), 200, {
                            "set-cookie": accounts.cookie("", true),
                        });
                }
                if (url.pathname === "/api/v1/auth/session" && request.method === "GET")
                    return json({
                        id: account.id,
                        displayName: account.displayName,
                        isAdmin: account.permissionScopes.includes("platform:admin"),
                        accountType: await accounts.accountType(account),
                    });
                if (url.pathname === "/api/v1/auth/mcp-connections" && request.method === "GET")
                    return json(
                        options.mcpAccounts
                            ? await options.mcpAccounts.list(account)
                            : { items: [] },
                    );
                const providerMatch = url.pathname.match(
                    /^\/api\/v1\/auth\/mcp-connections\/([a-z0-9][a-z0-9._-]{1,63})\/provider$/,
                );
                if (providerMatch?.[1])
                    return json(
                        {
                            code: "MCP_PROVIDER_RETIRED",
                            message: "业务认证表单已退役，请保存本人的业务票证。",
                        },
                        410,
                    );
                const bindingMatch = url.pathname.match(
                    /^\/api\/v1\/auth\/mcp-connections\/([a-z0-9][a-z0-9._-]{1,63})$/,
                );
                if (bindingMatch?.[1] && options.mcpAccounts) {
                    if (request.method === "POST")
                        return json(
                            await options.mcpAccounts.bind(
                                bindingMatch[1],
                                await body(request),
                                account,
                            ),
                        );
                    if (request.method === "DELETE")
                        return json(await options.mcpAccounts.disconnect(bindingMatch[1], account));
                }
                if (url.pathname === "/api/v1/auth/password" && request.method === "POST") {
                    await accounts.changePassword(await body(request), account);
                    return json({ ok: true }, 200, { "set-cookie": accounts.cookie("", true) });
                }
                if (url.pathname === "/api/v1/auth/users") {
                    if (request.method === "GET") return json(await accounts.list(account));
                    if (request.method === "POST")
                        return json(await accounts.create(await body(request), account), 201);
                }
                const resetMatch = url.pathname.match(
                    /^\/api\/v1\/auth\/users\/(platform-user:[0-9a-f-]{36})\/password$/i,
                );
                if (resetMatch?.[1] && request.method === "POST") {
                    await accounts.resetPassword(resetMatch[1], await body(request), account);
                    return json({ ok: true });
                }
                const userMatch = url.pathname.match(
                    /^\/api\/v1\/auth\/users\/(platform-user:[0-9a-f-]{36})$/i,
                );
                if (userMatch?.[1] && request.method === "PATCH") {
                    const value = await body(request);
                    if (
                        !value ||
                        typeof value !== "object" ||
                        Object.keys(value).length !== 1 ||
                        !("disabled" in value) ||
                        typeof value.disabled !== "boolean"
                    )
                        throw new ServiceError("INVALID_INPUT", "Invalid account update.", 400);
                    await accounts.setDisabled(userMatch[1], value.disabled, account);
                    return json({ ok: true });
                }
                throw new ServiceError("NOT_FOUND", "Resource not found.", 404);
            }
            if (url.pathname === "/api/v1/embed/exchange" && request.method === "POST") {
                if (options.embedTickets === undefined)
                    throw new ServiceError("NOT_FOUND", "Resource not found.", 404);
                const payload = await body(request);
                const ticket =
                    typeof payload === "object" && payload !== null && "ticket" in payload
                        ? (payload as { ticket?: unknown }).ticket
                        : undefined;
                if (typeof ticket !== "string")
                    throw new ServiceError(
                        "INVALID_EMBED_TICKET",
                        "Embed ticket is required.",
                        400,
                    );
                return json(
                    options.embedTickets.exchange(ticket, request.headers.get("origin")),
                    200,
                    {
                        "cache-control": "no-store",
                    },
                );
            }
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
            if (url.pathname.startsWith("/api/v1/trace-operations/"))
                return await handleTraceOperations(
                    request,
                    url,
                    principal,
                    options.traceOperations,
                    json,
                    body,
                );
            if (url.pathname === "/api/v1/run-traces/policy" && request.method === "GET") {
                if (!options.traces)
                    throw new ServiceError("TRACE_UNAVAILABLE", "运行追踪服务未启用。", 503);
                return json(await options.traces.governancePolicy(principal));
            }
            if (
                url.pathname === "/api/v1/run-traces/retention/preview" &&
                request.method === "POST"
            ) {
                if (!options.traces)
                    throw new ServiceError("TRACE_UNAVAILABLE", "运行追踪服务未启用。", 503);
                return json(await options.traces.previewCleanup(principal));
            }
            const cleanupMatch = url.pathname.match(
                /^\/api\/v1\/run-traces\/retention\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/execute$/i,
            );
            if (cleanupMatch?.[1] && request.method === "POST") {
                if (!options.traces)
                    throw new ServiceError("TRACE_UNAVAILABLE", "运行追踪服务未启用。", 503);
                return json(
                    await options.traces.executeCleanup(
                        cleanupMatch[1],
                        await body(request),
                        principal,
                    ),
                );
            }
            const exportMatch = url.pathname.match(
                /^\/api\/v1\/run-traces\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/export$/i,
            );
            if (exportMatch?.[1] && request.method === "POST") {
                if (!options.traces)
                    throw new ServiceError("TRACE_UNAVAILABLE", "运行追踪服务未启用。", 503);
                const document = await options.traces.exportRun(
                    exportMatch[1],
                    await body(request),
                    principal,
                );
                return json(document, 200, {
                    "content-disposition": `attachment; filename="run-trace-${exportMatch[1]}.json"`,
                });
            }
            const feedbackRun = url.pathname.match(
                /^\/api\/v1\/runs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/feedback$/i,
            )?.[1];
            const feedback = options.runFeedback;
            const privateResponse = { "cache-control": "no-store" };
            const feedbackSession = url.pathname.match(
                /^\/api\/v1\/sessions\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/feedback$/i,
            )?.[1];
            if (feedback && feedbackSession && request.method === "GET")
                return json(
                    await feedback.forSession(feedbackSession, principal),
                    200,
                    privateResponse,
                );
            if (feedback && feedbackRun) {
                if (request.method === "GET")
                    return json(await feedback.get(feedbackRun, principal), 200, privateResponse);
                if (request.method === "PUT")
                    return json(
                        await feedback.save(feedbackRun, principal, await body(request)),
                        200,
                        privateResponse,
                    );
                if (request.method === "DELETE") {
                    await feedback.remove(feedbackRun, principal);
                    return new Response(null, { status: 204, headers: privateResponse });
                }
            }
            if (feedback && request.method === "GET" && url.pathname === "/api/v1/run-feedback")
                return json(
                    await feedback.list(
                        principal,
                        url.searchParams.get("rating"),
                        url.searchParams.get("before"),
                    ),
                    200,
                    privateResponse,
                );
            if (request.method === "GET" && url.pathname === "/api/v1/run-traces") {
                if (!options.traces)
                    throw new ServiceError("TRACE_UNAVAILABLE", "运行追踪服务未启用。", 503);
                return json(await options.traces.list(url.searchParams, principal));
            }
            const traceMatch = url.pathname.match(
                /^\/api\/v1\/run-traces\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/spans\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(input|output))?$/i,
            );
            if (request.method === "GET" && traceMatch?.[1]) {
                if (!options.traces)
                    throw new ServiceError("TRACE_UNAVAILABLE", "运行追踪服务未启用。", 503);
                const reader = feedback
                    ? await feedback.traceReader(traceMatch[1], principal)
                    : principal;
                if (traceMatch[2] && (traceMatch[3] === "input" || traceMatch[3] === "output"))
                    return json(
                        await options.traces.content(
                            traceMatch[1],
                            traceMatch[2],
                            traceMatch[3],
                            reader,
                        ),
                    );
                return json(
                    await options.traces.detail(
                        traceMatch[1],
                        url.searchParams.get("cursor"),
                        reader,
                    ),
                );
            }

            const attachmentService = options.service.attachments;
            if (url.pathname === "/api/v1/attachments/policy" && request.method === "GET") {
                if (!attachmentService)
                    throw new ServiceError("ATTACHMENTS_UNAVAILABLE", "附件服务未启用。", 503);
                return json(attachmentService.policy, 200, { "cache-control": "no-store" });
            }
            const attachmentMatch = url.pathname.match(
                /^\/api\/v1\/sessions\/([0-9a-f-]+)\/attachments(?:\/([0-9a-f-]+))?(?:\/(content|text|csv-source|csv-draft))?$/i,
            );
            if (attachmentMatch && attachmentService) {
                const sessionId = attachmentMatch[1]!;
                const id = attachmentMatch[2];
                const action = attachmentMatch[3];
                if (!id && !action && request.method === "POST")
                    return json(
                        await attachmentService.upload(sessionId, request, principal),
                        201,
                        {
                            "cache-control": "no-store",
                        },
                    );
                if (id && !action && request.method === "GET")
                    return json(
                        attachmentService.dto(
                            await attachmentService.require(sessionId, id, principal),
                        ),
                        200,
                        { "cache-control": "no-store" },
                    );
                if (id && !action && request.method === "DELETE") {
                    await attachmentService.remove(sessionId, id, principal);
                    return new Response(null, { status: 204 });
                }
                if (id && action === "content" && request.method === "GET")
                    return attachmentService.download(sessionId, id, principal);
                if (id && action === "csv-draft" && request.method === "PATCH") {
                    const parsed = z
                        .object({
                            runId: z.string().uuid(),
                            version: z.number().int().positive(),
                            edits: z.record(
                                z.string().min(1).max(128),
                                z
                                    .object({
                                        value: z.string().max(10000),
                                        reason: z.string().trim().min(1).max(500),
                                    })
                                    .strict(),
                            ),
                        })
                        .strict()
                        .safeParse(await body(request));
                    if (!parsed.success || Object.keys(parsed.data.edits).length === 0)
                        throw new ServiceError("CSV_DRAFT_INPUT", "草稿编辑请求无效。", 400);

                    const { runId, version, edits } = parsed.data;
                    const run = await options.service.store.requireRun(runId, principal);
                    if (
                        run.sessionId !== sessionId ||
                        !run.attachments?.some((item) => item.id === id)
                    )
                        throw new ServiceError("NOT_FOUND", "附件不在此运行中。", 404);
                    return json(
                        await attachmentService.updateCsvDraft(
                            sessionId,
                            id,
                            principal,
                            version,
                            edits,
                        ),
                    );
                }
                if (id && action === "csv-draft" && request.method === "POST") {
                    if (!options.csvDraftRuntime)
                        throw new ServiceError("CSV_DRAFT_UNAVAILABLE", "草稿服务不可用。", 503);
                    const parsed = z
                        .object({
                            runId: z.string().uuid(),
                            serverId: z.string().min(1).max(64),
                            toolName: z.string().min(1).max(128),
                            version: z.number().int().positive().optional(),
                            confirmationId: z.string().uuid().optional(),
                        })
                        .strict()
                        .safeParse(await body(request));
                    if (!parsed.success)
                        throw new ServiceError("CSV_DRAFT_INPUT", "草稿请求无效。", 400);

                    // 草稿只接受当前会话 Run 实际选中的附件。
                    const run = await options.service.store.requireRun(
                        parsed.data.runId,
                        principal,
                    );
                    if (
                        run.sessionId !== sessionId ||
                        !run.attachments?.some((item) => item.id === id)
                    )
                        throw new ServiceError("NOT_FOUND", "附件不在此运行中。", 404);
                    const { version, confirmationId, ...input } = parsed.data;
                    if (confirmationId && version === undefined)
                        throw new ServiceError(
                            "CSV_DRAFT_INPUT",
                            "确认提交必须指定草稿版本。",
                            400,
                        );
                    return json(
                        await options.csvDraftRuntime(
                            attachmentService,
                            principal,
                            {
                                ...input,
                                sessionId,
                                attachmentId: id,
                                ...(version === undefined ? {} : { version }),
                                ...(confirmationId ? { confirmationId } : {}),
                                ...(principal.authorizationRef
                                    ? { authorizationRef: principal.authorizationRef }
                                    : {}),
                            },
                            request.signal,
                        ),
                    );
                }
                if (id && action === "csv-source" && request.method === "GET")
                    return json(await attachmentService.csvSource(sessionId, id, principal), 200, {
                        "cache-control": "no-store",
                    });
                if (id && action === "text" && request.method === "GET")
                    return json(
                        { sections: await attachmentService.sections(sessionId, id, principal) },
                        200,
                        { "cache-control": "no-store" },
                    );
            }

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
            if (
                options.mcpManagement &&
                url.pathname === "/api/v1/mcp/protection-audit/sources" &&
                request.method === "GET"
            ) {
                return json(
                    { items: await options.mcpManagement.protectionAuditSources(principal) },
                    200,
                    { "cache-control": "no-store" },
                );
            }
            const auditRetry =
                /^\/api\/v1\/mcp\/protection-audit\/sources\/([a-z0-9][a-z0-9._-]{1,63})\/retry$/.exec(
                    url.pathname,
                );
            if (options.mcpManagement && auditRetry?.[1] && request.method === "POST") {
                return json(
                    await options.mcpManagement.retryProtectionAuditSource(
                        auditRetry[1],
                        principal,
                        request.body ? await body(request) : undefined,
                    ),
                    202,
                    { "cache-control": "no-store" },
                );
            }
            if (
                url.pathname === "/api/v1/mcp/protection-audit" &&
                request.method === "GET" &&
                options.mcpManagement
            ) {
                for (const key of url.searchParams.keys())
                    if (url.searchParams.getAll(key).length !== 1)
                        throw new ServiceError("INVALID_INPUT", "审计查询参数不能重复。", 400);
                return json(
                    await options.mcpManagement.protectionAudit(
                        Object.fromEntries(url.searchParams),
                        principal,
                    ),
                    200,
                    { "cache-control": "no-store" },
                );
            }
            // 个人自定义 MCP 已退役：入口返回受控提示，旧记录与密文保留但不被读取或加载。
            if (url.pathname.startsWith("/api/v1/mcp/personal/connections"))
                throw new ServiceError(
                    "MCP_PERSONAL_RETIRED",
                    "个人自定义 MCP 已退役，请由平台管理员登记连接并审批工具。",
                    410,
                );
            const mcpManagement = options.mcpManagement;
            const mcpPath = url.pathname;
            if (mcpPath === "/api/v1/mcp/connections" && mcpManagement) {
                if (request.method === "GET")
                    return json(mcpManagement.list(principal), 200, {
                        "cache-control": "no-store",
                    });
                if (request.method === "POST")
                    return json(await mcpManagement.save(await body(request), principal), 201);
            }
            const mcpConnectionMatch = mcpPath.match(
                /^\/api\/v1\/mcp\/connections\/([a-z0-9._-]+)(?:\/(test|approval|state|skills-test|skills-approval))?$/,
            );
            if (mcpConnectionMatch && mcpManagement) {
                const id = mcpConnectionMatch[1]!;
                const action = mcpConnectionMatch[2];
                if (action === "skills-test" && request.method === "POST")
                    return json(
                        await mcpManagement.testSkills(id, await body(request), principal),
                        200,
                        {
                            "cache-control": "no-store",
                        },
                    );
                if (action === "skills-approval" && request.method === "POST")
                    return json(
                        await mcpManagement.approveSkills(id, await body(request), principal),
                        200,
                        {
                            "cache-control": "no-store",
                        },
                    );
                if (action === "skills-approval" && request.method === "DELETE")
                    return json(
                        await mcpManagement.revokeSkills(id, await body(request), principal),
                        200,
                        {
                            "cache-control": "no-store",
                        },
                    );
                if (!action && request.method === "PUT")
                    return json(await mcpManagement.save(await body(request), principal, id));
                if (!action && request.method === "DELETE")
                    return json(await mcpManagement.remove(id, await body(request), principal));
                if (action === "test" && request.method === "POST")
                    return json(await mcpManagement.test(id, await body(request), principal), 200, {
                        "cache-control": "no-store",
                    });
                if (action === "approval" && request.method === "POST")
                    return json(await mcpManagement.approve(id, await body(request), principal));
                if (action === "state" && request.method === "POST")
                    return json(await mcpManagement.setEnabled(id, await body(request), principal));
            }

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
            if (url.pathname === "/api/v1/sessions" && request.method === "POST")
                return json(
                    await options.service.createSession(await body(request), principal),
                    201,
                );
            if (url.pathname === "/api/v1/sessions" && request.method === "GET")
                return json({ items: await options.service.store.listSessions(principal) });
            if (url.pathname === "/api/v1/sessions/page" && request.method === "GET") {
                const query = sessionPageQuerySchema.safeParse(
                    Object.fromEntries(url.searchParams),
                );
                if (!query.success)
                    throw new ServiceError(
                        "INVALID_SESSION_PAGE",
                        "Invalid session pagination parameters.",
                        400,
                    );
                return json(
                    await options.service.store.listSessionPage(principal, {
                        limit: query.data.limit,
                        ...(query.data.before === undefined ? {} : { before: query.data.before }),
                    }),
                );
            }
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
                    return json(
                        await models.save(await body(request), principal, personalMatch[1]),
                    );
                if (personalMatch[1] && personalMatch[2] === "test" && request.method === "POST")
                    return json(
                        await models.test(personalMatch[1], await body(request), principal),
                    );
                throw new ServiceError("NOT_FOUND", "Resource not found.", 404);
            }
            if (url.pathname === "/api/v1/models/configuration" && options.service.models) {
                if (request.method === "GET")
                    return json(options.service.models.list(principal, true), 200, {
                        "cache-control": "no-store",
                    });
                if (request.method === "POST")
                    return json(
                        await options.service.models.save(await body(request), principal),
                        201,
                    );
            }
            const modelMatch = url.pathname.match(
                /^\/api\/v1\/models\/configuration\/([a-z0-9._-]+)(?:\/(test))?$/,
            );
            if (modelMatch && options.service.models) {
                if (request.method === "PUT" && !modelMatch[2])
                    return json(
                        await options.service.models.save(
                            await body(request),
                            principal,
                            modelMatch[1],
                        ),
                    );
                if (request.method === "POST" && modelMatch[2] === "test")
                    return json(
                        await options.service.models.test(
                            modelMatch[1]!,
                            await body(request),
                            principal,
                        ),
                        200,
                        { "cache-control": "no-store" },
                    );
            }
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

            const sessionMatch = url.pathname.match(/^\/api\/v1\/sessions\/([0-9a-f-]+)$/i);
            if (sessionMatch?.[1] !== undefined) {
                const id = sessionMatch[1];
                if (request.method === "GET")
                    return json(await options.service.store.requireSession(id, principal));
                if (request.method === "PATCH")
                    return json(
                        await options.service.patchSession(id, await body(request), principal),
                    );
                if (request.method === "DELETE") {
                    await options.service.store.deleteSession(id, principal);
                    return new Response(null, { status: 204 });
                }
            }
            const messagesMatch = url.pathname.match(
                /^\/api\/v1\/sessions\/([0-9a-f-]+)\/messages$/i,
            );
            if (messagesMatch?.[1] !== undefined && request.method === "GET")
                return json({
                    items: await options.service.store.listMessages(messagesMatch[1], principal),
                    pendingInterrupts: (
                        await options.service.store.listPendingInterrupts(
                            messagesMatch[1],
                            principal,
                        )
                    ).map((interrupt) => ({
                        id: interrupt.id,
                        runId: interrupt.runId,
                        reason: interrupt.reason,
                        ...(interrupt.toolCallId === undefined
                            ? {}
                            : { toolCallId: interrupt.toolCallId }),
                        ...(interrupt.message === undefined ? {} : { message: interrupt.message }),
                        ...(interrupt.expiresAt === undefined
                            ? {}
                            : { expiresAt: interrupt.expiresAt }),
                        ...(interrupt.form === undefined ? {} : { form: interrupt.form }),
                    })),
                });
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
                    request.headers.get("last-event-id") ??
                    url.searchParams.get("cursor") ??
                    undefined;
                await options.service.store.listEvents(eventsMatch[1], principal, cursor);
                const events = options.service.store.streamEvents(
                    eventsMatch[1],
                    principal,
                    cursor,
                );
                return eventStreamResponse(events, (event: AssistantEvent) =>
                    sseFrame(event.eventId, event.type, event),
                );
            }
            const agUiEventsMatch = url.pathname.match(
                /^\/api\/v1\/runs\/([0-9a-f-]+)\/ag-ui\/events$/i,
            );
            if (agUiEventsMatch?.[1] !== undefined && request.method === "GET") {
                const cursor =
                    request.headers.get("last-event-id") ??
                    url.searchParams.get("cursor") ??
                    undefined;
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
                const run = await options.service.resumeRun(
                    resumeMatch[1],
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
            const evidenceMatch = url.pathname.match(/^\/api\/v1\/evidence\/(.+)$/);
            if (evidenceMatch?.[1] !== undefined && request.method === "GET")
                return json(
                    await options.service.resolveEvidence(
                        decodeURIComponent(evidenceMatch[1]),
                        principal,
                    ),
                );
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
