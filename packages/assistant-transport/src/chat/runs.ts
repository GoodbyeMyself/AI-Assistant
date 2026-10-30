import type { ResumeRunRequest } from "@assistant/contracts";

import type { RunDto, EvidenceDto } from "../types/resources.js";

import type { HttpClient } from "../client/http-client.js";

type JsonObject = Record<string, unknown>;

export function createRunsClient(http: HttpClient) {
  return {
    createContextSnapshot(
      context: JsonObject,
      mode: "assistant" | "standalone" = "standalone",
    ): Promise<{ id: string; version: string; capturedAt: string }> {
      return http.request("/context/snapshots", {
        method: "POST",
        headers: { "x-assistant-mode": mode },
        body: JSON.stringify(context),
      });
    },

    createRun(
      sessionId: string,
      input: {
        message: string;
        contextSnapshotId: string;
        clientRequestId: string;
        attachmentIds?: string[];
      },
    ): Promise<RunDto> {
      return http.request(`/sessions/${encodeURIComponent(sessionId)}/runs`, {
        method: "POST",
        body: JSON.stringify(input),
      });
    },

    getRun(runId: string): Promise<RunDto> {
      return http.request(`/runs/${encodeURIComponent(runId)}`);
    },

    cancelRun(runId: string): Promise<{ status: string }> {
      return http.request(`/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" });
    },

    resumeRun(runId: string, input: ResumeRunRequest): Promise<RunDto> {
      return http.request(`/runs/${encodeURIComponent(runId)}/resume`, {
        method: "POST",
        body: JSON.stringify(input),
      });
    },

    resolveEvidence(referenceId: string): Promise<EvidenceDto> {
      return http.request(`/evidence/${encodeURIComponent(referenceId)}`);
    },
  };
}
