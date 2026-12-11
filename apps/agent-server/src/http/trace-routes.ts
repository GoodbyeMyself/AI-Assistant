/** 运行追踪、反馈与审计运维 HTTP 路由。 */
import type { VerifiedPrincipal } from "@assistant/context";
import type { ApiHandlerOptions } from "./api-options.js";
import { body, json } from "./http-support.js";
import { ServiceError } from "../shared/errors.js";
import { handleTraceOperations } from "./trace-operations.js";

/** 处理匹配的功能请求；未匹配时交回入口，异常由入口统一转换。 */
export async function handleTraceRoutes(
    request: Request,
    url: URL,
    principal: VerifiedPrincipal,
    options: ApiHandlerOptions,
): Promise<Response | undefined> {
    if (
        url.pathname === "/api/v1/run-evaluation/experiments" &&
        ["GET", "POST"].includes(request.method)
    ) {
        if (!options.runEvaluation || !options.startEvaluationExperiment)
            throw new ServiceError("EVALUATION_UNAVAILABLE", "离线实验服务未启用。", 503);
        const result =
            request.method === "POST"
                ? await options.startEvaluationExperiment(await body(request), principal)
                : await options.runEvaluation.experiments.read(
                      url.searchParams.get("id") ?? "",
                      principal,
                  );
        return json(result, request.method === "POST" ? 202 : 200, { "cache-control": "no-store" });
    }
    const evaluationSets = url.pathname === "/api/v1/run-evaluation/sets";
    if (
        (url.pathname === "/api/v1/run-evaluation" || evaluationSets) &&
        ["GET", "POST"].includes(request.method)
    ) {
        if (!options.runEvaluation)
            throw new ServiceError("TRACE_UNAVAILABLE", "运行评测服务未启用。", 503);
        const service = evaluationSets ? options.runEvaluation.sets : options.runEvaluation;
        const result =
            request.method === "GET"
                ? await service.read(url.searchParams, principal)
                : await service.write(await body(request), principal);
        return json(result, 200, { "cache-control": "no-store" });
    }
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
    if (url.pathname === "/api/v1/run-traces/retention/preview" && request.method === "POST") {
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
            await options.traces.executeCleanup(cleanupMatch[1], await body(request), principal),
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
        return json(await feedback.forSession(feedbackSession, principal), 200, privateResponse);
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
        const reader = feedback ? await feedback.traceReader(traceMatch[1], principal) : principal;
        if (traceMatch[2] && (traceMatch[3] === "input" || traceMatch[3] === "output"))
            return json(
                await options.traces.content(traceMatch[1], traceMatch[2], traceMatch[3], reader),
            );
        return json(
            await options.traces.detail(traceMatch[1], url.searchParams.get("cursor"), reader),
        );
    }
    return undefined;
}
