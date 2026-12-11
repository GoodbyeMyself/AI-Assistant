/** HTTP 请求与可信身份处理。 */

import type { VerifiedPrincipal } from "@assistant/context";
import type { TraceOperationsService } from "../modules/traces/operations/service.js";
import { ServiceError } from "../shared/errors.js";

/** 路由 `/api/v1/trace-operations` 审计运维 HTTP API。 */
export async function handleTraceOperations(
    request: Request,
    url: URL,
    principal: VerifiedPrincipal,
    service: TraceOperationsService | undefined,
    json: (value: unknown, status?: number, headers?: Record<string, string>) => Response,
    body: (request: Request) => Promise<unknown>,
): Promise<Response> {
    if (!service)
        throw new ServiceError("TRACE_OPERATIONS_UNAVAILABLE", "审计运维服务未启用。", 503);
    const path = url.pathname.slice("/api/v1/trace-operations".length);
    if (request.method === "GET") {
        if (path === "/policy") return json(await service.policy(principal));
        if (path === "/metrics") return json(await service.metrics(url.searchParams, principal));
        if (path === "/alerts") return json(await service.alerts(principal));
        if (path === "/archives") return json(await service.archives(url.searchParams, principal));
        if (path === "/keys") return json(await service.keyInventory(principal));
        const download = path.match(
            /^\/archives\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/document$/i,
        );
        if (download?.[1])
            return json(await service.archiveDocument(download[1], principal), 200, {
                "content-disposition": `attachment; filename="trace-archive-${download[1]}.json"`,
            });
    }
    if (request.method === "POST") {
        if (path === "/archives")
            return json(await service.createArchive(await body(request), principal), 201);
        if (path === "/evaluate") return json(await service.evaluateAuthorized(principal));
        if (path === "/keys/preview") return json(await service.prepareRotation(principal));
        const archive = path.match(
            /^\/archives\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/(purge|rotate)$/i,
        );
        if (archive?.[1])
            return archive[2] === "purge"
                ? json(await service.purgeArchive(archive[1], await body(request), principal))
                : json(await service.rotateArchive(archive[1], principal));
        const rotation = path.match(
            /^\/keys\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/execute$/i,
        );
        if (rotation?.[1])
            return json(await service.executeRotation(rotation[1], await body(request), principal));
        const alert = path.match(/^\/alerts\/([a-f0-9]{64})\/ack$/i);
        if (alert?.[1]) return json(await service.acknowledge(alert[1], principal));
    }
    throw new ServiceError("NOT_FOUND", "审计运维接口不存在。", 404);
}
