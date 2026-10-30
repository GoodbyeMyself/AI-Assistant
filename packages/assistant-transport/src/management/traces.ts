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

export function createTracesClient(http: HttpClient) {
  return {
    traceOperationsPolicy(): Promise<TraceOperationsPolicy> {
      return http.request("/trace-operations/policy");
    },

    traceMetrics(from?: string, to?: string): Promise<TraceMetrics> {
      const q = new URLSearchParams();
      if (from) q.set("from", from);
      if (to) q.set("to", to);
      return http.request(`/trace-operations/metrics?${q}`);
    },

    traceAlerts(): Promise<{ items: TraceAlert[]; truncated: boolean }> {
      return http.request("/trace-operations/alerts");
    },

    acknowledgeTraceAlert(id: string): Promise<{ status: string }> {
      return http.request(`/trace-operations/alerts/${encodeURIComponent(id)}/ack`, {
        method: "POST",
      });
    },

    evaluateTraceAlerts(): Promise<{ healthy: boolean }> {
      return http.request("/trace-operations/evaluate", { method: "POST" });
    },

    traceArchives(cursor?: string): Promise<{ items: TraceArchive[]; nextCursor?: string }> {
      return http.request(
        `/trace-operations/archives${cursor ? "?cursor=" + encodeURIComponent(cursor) : ""}`,
      );
    },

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

    downloadTraceArchive(id: string): Promise<unknown> {
      return http.request(`/trace-operations/archives/${encodeURIComponent(id)}/document`);
    },

    purgeTraceArchive(id: string): Promise<{ status: string }> {
      return http.request(`/trace-operations/archives/${encodeURIComponent(id)}/purge`, {
        method: "POST",
        body: JSON.stringify({ confirm: id }),
      });
    },

    rotateTraceArchive(id: string): Promise<TraceArchive> {
      return http.request(`/trace-operations/archives/${encodeURIComponent(id)}/rotate`, {
        method: "POST",
      });
    },

    traceKeyInventory(): Promise<TraceKeyInventory> {
      return http.request("/trace-operations/keys");
    },

    prepareTraceRotation(): Promise<TraceRotationPlan> {
      return http.request("/trace-operations/keys/preview", { method: "POST" });
    },

    executeTraceRotation(
      id: string,
      confirmationDigest: string,
    ): Promise<{ rotatedSpans: number }> {
      return http.request(`/trace-operations/keys/${encodeURIComponent(id)}/execute`, {
        method: "POST",
        body: JSON.stringify({ confirmationDigest }),
      });
    },

    traceGovernancePolicy(): Promise<TraceGovernancePolicy> {
      return http.request("/run-traces/policy");
    },

    previewTraceCleanup(): Promise<TraceCleanupPlan> {
      return http.request("/run-traces/retention/preview", { method: "POST" });
    },

    executeTraceCleanup(id: string, confirmationDigest: string): Promise<TraceCleanupResult> {
      return http.request(`/run-traces/retention/${encodeURIComponent(id)}/execute`, {
        method: "POST",
        body: JSON.stringify({ confirmationDigest }),
      });
    },

    exportRunTrace(id: string, includeContent: boolean): Promise<TraceExportDocument> {
      return http.request(`/run-traces/${encodeURIComponent(id)}/export`, {
        method: "POST",
        body: JSON.stringify({ includeContent }),
      });
    },

    listRunTraces(query: { cursor?: string; sessionId?: string } = {}): Promise<RunTracePage> {
      const params = new URLSearchParams();
      if (query.cursor) params.set("cursor", query.cursor);
      if (query.sessionId) params.set("sessionId", query.sessionId);
      return http.request(`/run-traces?${params}`);
    },

    getRunTrace(id: string, cursor?: string): Promise<RunTraceDetail> {
      return http.request(
        `/run-traces/${encodeURIComponent(id)}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
    },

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
