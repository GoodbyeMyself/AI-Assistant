/** 追踪模块，负责 src/management 下的实现。 */

import type {
    RunTracePage,
    RunTraceDetail,
    TraceGovernancePolicy,
    TraceCleanupPlan,
    TraceCleanupResult,
    TraceExportDocument,
    TraceOperationsPolicy,
    TraceMetrics,
    TraceAlert,
    TraceArchive,
    TraceKeyInventory,
    TraceRotationPlan,
} from "@assistant/contracts";

import type { HttpClient } from "../client/http-client.js";

/** 创建追踪客户端。 */
export function createTracesClient(http: HttpClient) {
    return {
        /** 提供追踪操作策略。 */
        traceOperationsPolicy(): Promise<TraceOperationsPolicy> {
            return http.request("/trace-operations/policy");
        },

        /** 提供追踪Metrics。 */
        traceMetrics(from?: string, to?: string): Promise<TraceMetrics> {
            const q = new URLSearchParams();
            if (from) q.set("from", from);
            if (to) q.set("to", to);
            return http.request(`/trace-operations/metrics?${q}`);
        },

        /** 提供追踪Alerts。 */
        traceAlerts(): Promise<{ items: TraceAlert[]; truncated: boolean }> {
            return http.request("/trace-operations/alerts");
        },

        /** 提供acknowledge追踪Alert。 */
        acknowledgeTraceAlert(id: string): Promise<{ status: string }> {
            return http.request(`/trace-operations/alerts/${encodeURIComponent(id)}/ack`, {
                method: "POST",
            });
        },

        /** 提供evaluate追踪Alerts。 */
        evaluateTraceAlerts(): Promise<{ healthy: boolean }> {
            return http.request("/trace-operations/evaluate", { method: "POST" });
        },

        /** 提供追踪Archives。 */
        traceArchives(cursor?: string): Promise<{ items: TraceArchive[]; nextCursor?: string }> {
            return http.request(
                `/trace-operations/archives${cursor ? "?cursor=" + encodeURIComponent(cursor) : ""}`,
            );
        },

        /** 创建追踪归档。 */
        createTraceArchive(
            runId: string,
            includeContent: boolean,
            requestId: string,
        ): Promise<TraceArchive> {
            return http.request("/trace-operations/archives", {
                method: "POST",
                body: JSON.stringify({ runId, includeContent, requestId }),
            });
        },

        /** 提供download追踪归档。 */
        downloadTraceArchive(id: string): Promise<unknown> {
            return http.request(`/trace-operations/archives/${encodeURIComponent(id)}/document`);
        },

        /** 提供purge追踪归档。 */
        purgeTraceArchive(id: string): Promise<{ status: string }> {
            return http.request(`/trace-operations/archives/${encodeURIComponent(id)}/purge`, {
                method: "POST",
                body: JSON.stringify({ confirm: id }),
            });
        },

        /** 提供rotate追踪归档。 */
        rotateTraceArchive(id: string): Promise<TraceArchive> {
            return http.request(`/trace-operations/archives/${encodeURIComponent(id)}/rotate`, {
                method: "POST",
            });
        },

        /** 提供追踪键Inventory。 */
        traceKeyInventory(): Promise<TraceKeyInventory> {
            return http.request("/trace-operations/keys");
        },

        /** 提供prepare追踪Rotation。 */
        prepareTraceRotation(): Promise<TraceRotationPlan> {
            return http.request("/trace-operations/keys/preview", { method: "POST" });
        },

        /** 执行追踪Rotation。 */
        executeTraceRotation(
            id: string,
            confirmationDigest: string,
        ): Promise<{ rotatedSpans: number }> {
            return http.request(`/trace-operations/keys/${encodeURIComponent(id)}/execute`, {
                method: "POST",
                body: JSON.stringify({ confirmationDigest }),
            });
        },

        /** 提供追踪Governance策略。 */
        traceGovernancePolicy(): Promise<TraceGovernancePolicy> {
            return http.request("/run-traces/policy");
        },

        /** 提供preview追踪Cleanup。 */
        previewTraceCleanup(): Promise<TraceCleanupPlan> {
            return http.request("/run-traces/retention/preview", { method: "POST" });
        },

        /** 执行追踪Cleanup。 */
        executeTraceCleanup(id: string, confirmationDigest: string): Promise<TraceCleanupResult> {
            return http.request(`/run-traces/retention/${encodeURIComponent(id)}/execute`, {
                method: "POST",
                body: JSON.stringify({ confirmationDigest }),
            });
        },

        /** 提供导出运行追踪。 */
        exportRunTrace(id: string, includeContent: boolean): Promise<TraceExportDocument> {
            return http.request(`/run-traces/${encodeURIComponent(id)}/export`, {
                method: "POST",
                body: JSON.stringify({ includeContent }),
            });
        },

        /** 列出运行追踪。 */
        listRunTraces(query: { cursor?: string; sessionId?: string } = {}): Promise<RunTracePage> {
            const params = new URLSearchParams();
            if (query.cursor) params.set("cursor", query.cursor);
            if (query.sessionId) params.set("sessionId", query.sessionId);
            return http.request(`/run-traces?${params}`);
        },

        /** 获取运行追踪。 */
        getRunTrace(id: string, cursor?: string): Promise<RunTraceDetail> {
            return http.request(
                `/run-traces/${encodeURIComponent(id)}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
            );
        },

        /** 获取运行追踪内容。 */
        getRunTraceContent(
            runId: string,
            spanId: string,
            side: "input" | "output",
        ): Promise<{ value: unknown; policyVersion: string; digest?: string }> {
            return http.request(
                `/run-traces/${encodeURIComponent(runId)}/spans/${encodeURIComponent(spanId)}/${side}`,
            );
        },
    };
}
