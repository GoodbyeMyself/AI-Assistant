/** runs模块，负责 src/chat 下的实现。 */

import type { ResumeRunRequest } from "@assistant/contracts";

import type { RunDto, EvidenceDto } from "../types/resources.js";

import type { HttpClient } from "../client/http-client.js";

type JsonObject = Record<string, unknown>;

/** 创建Runs客户端。 */
export function createRunsClient(http: HttpClient) {
    return {
        /** 创建上下文快照。 */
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

        /** 创建运行。 */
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

        /** 获取运行。 */
        getRun(runId: string): Promise<RunDto> {
            return http.request(`/runs/${encodeURIComponent(runId)}`);
        },

        /** 取消运行。 */
        cancelRun(runId: string): Promise<{ status: string }> {
            return http.request(`/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" });
        },

        /** 提供恢复运行。 */
        resumeRun(runId: string, input: ResumeRunRequest): Promise<RunDto> {
            return http.request(`/runs/${encodeURIComponent(runId)}/resume`, {
                method: "POST",
                body: JSON.stringify(input),
            });
        },

        /** 解析证据。 */
        resolveEvidence(referenceId: string): Promise<EvidenceDto> {
            return http.request(`/evidence/${encodeURIComponent(referenceId)}`);
        },
    };
}
