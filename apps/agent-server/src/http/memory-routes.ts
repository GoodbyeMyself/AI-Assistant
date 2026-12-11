/** 统一鉴权后的本人记忆路由。 */
import type { VerifiedPrincipal } from "@assistant/context";
import { z } from "zod";
import type { MemoryService } from "../modules/memory/service.js";
import { notFound, ServiceError } from "../shared/errors.js";
import { body, json } from "./http-support.js";

export async function handleMemoryRoutes(
    request: Request,
    url: URL,
    principal: VerifiedPrincipal,
    memory?: MemoryService,
) {
    const path = url.pathname;
    if (!/^\/api\/v1\/me\/(?:memories|memory-settings|history-search)(?:\/|$)/.test(path)) return;
    if (!memory) throw new ServiceError("MEMORY_UNAVAILABLE", "当前环境未启用记忆存储。", 503);
    const respond = (value: unknown, status = 200) =>
        json(value, status, { "cache-control": "no-store" });
    if (path === "/api/v1/me/memory-settings") {
        if (request.method === "GET") return respond(await memory.settings(principal));
        if (request.method === "PATCH")
            return respond(await memory.saveSettings(principal, await body(request)));
    }
    if (path === "/api/v1/me/history-search" && request.method === "GET")
        return respond(await memory.search(principal, url.searchParams));
    if (path === "/api/v1/me/memories") {
        if (request.method === "GET") return respond(await memory.list(principal));
        if (request.method === "POST")
            return respond(await memory.save(principal, await body(request)), 201);
    }
    const id = z.uuid().safeParse(path.split("/").at(-1));
    if (id.success && path === `/api/v1/me/history-search/${id.data}` && request.method === "GET")
        return respond(await memory.source(principal, id.data));
    if (id.success && path === `/api/v1/me/memories/${id.data}`) {
        if (request.method === "PATCH")
            return respond(await memory.save(principal, await body(request), id.data));
        if (request.method === "DELETE") {
            await memory.remove(principal, id.data);
            return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
        }
    }
    throw notFound();
}
