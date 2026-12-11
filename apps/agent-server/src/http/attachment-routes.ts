/** 私有附件与 CSV 草稿 HTTP 路由，复用当前主体和 Run 归属检查。 */
import type { VerifiedPrincipal } from "@assistant/context";
import type { ApiHandlerOptions } from "./api-options.js";
import { body, json } from "./http-support.js";
import { ServiceError } from "../shared/errors.js";
import { z } from "zod";

/** 处理匹配的功能请求；未匹配时交回入口，异常由入口统一转换。 */
export async function handleAttachmentRoutes(
    request: Request,
    url: URL,
    principal: VerifiedPrincipal,
    options: ApiHandlerOptions,
): Promise<Response | undefined> {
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
            return json(await attachmentService.upload(sessionId, request, principal), 201, {
                "cache-control": "no-store",
            });
        if (id && !action && request.method === "GET")
            return json(
                attachmentService.dto(await attachmentService.require(sessionId, id, principal)),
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
            if (run.sessionId !== sessionId || !run.attachments?.some((item) => item.id === id))
                throw new ServiceError("NOT_FOUND", "附件不在此运行中。", 404);
            return json(
                await attachmentService.updateCsvDraft(sessionId, id, principal, version, edits),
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
            if (!parsed.success) throw new ServiceError("CSV_DRAFT_INPUT", "草稿请求无效。", 400);

            // 草稿只接受当前会话 Run 实际选中的附件。
            const run = await options.service.store.requireRun(parsed.data.runId, principal);
            if (run.sessionId !== sessionId || !run.attachments?.some((item) => item.id === id))
                throw new ServiceError("NOT_FOUND", "附件不在此运行中。", 404);
            const { version, confirmationId, ...input } = parsed.data;
            if (confirmationId && version === undefined)
                throw new ServiceError("CSV_DRAFT_INPUT", "确认提交必须指定草稿版本。", 400);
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
    return undefined;
}
