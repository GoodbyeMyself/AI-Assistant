/** 公开认证与票据交换路由；保留账户认证、Origin 和限流检查。 */
import type { ApiHandlerOptions } from "./api-options.js";
import { body, json } from "./http-support.js";
import { ServiceError } from "../shared/errors.js";
import type { FixedWindowRateLimiter } from "./http-support.js";

/** 处理匹配的功能请求；未匹配时交回入口，异常由入口统一转换。 */
export async function handlePublicAuth(
    request: Request,
    url: URL,
    options: ApiHandlerOptions,
    limiter: FixedWindowRateLimiter,
): Promise<Response | undefined> {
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
            if (input.action === "exchange" || input.action === "link" || input.action === "switch")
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
            if (request.method === "GET") return json(await options.hostHandoff.list(account));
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
                options.mcpAccounts ? await options.mcpAccounts.list(account) : { items: [] },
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
                    await options.mcpAccounts.bind(bindingMatch[1], await body(request), account),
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
            throw new ServiceError("INVALID_EMBED_TICKET", "Embed ticket is required.", 400);
        return json(options.embedTickets.exchange(ticket, request.headers.get("origin")), 200, {
            "cache-control": "no-store",
        });
    }
    return undefined;
}
