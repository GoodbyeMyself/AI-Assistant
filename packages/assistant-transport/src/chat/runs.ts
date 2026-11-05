/** Run、上下文快照与 Evidence 的 REST 客户端。 */

import type { ResumeRunRequest } from "@assistant/contracts";

import type { RunDto, EvidenceDto } from "../types/resources.js";

import type { HttpClient } from "../client/http-client.js";

type JsonObject = Record<string, unknown>;

/** 创建绑定 HttpClient 的 Run 域 API 门面。 */
export function createRunsClient(http: HttpClient) {
    return {
        /**
         * 将页面 Context 固化为快照。
         * x-assistant-mode 告知服务端当前为嵌入助手或独立 Shell，影响策略校验。
         */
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

        /** 在会话下创建 Run；路径参数对 sessionId 做 URL 编码。 */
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

        /** 按 runId 查询 Run 状态，供轮询或 SSE 断线后的终态判断。 */
        getRun(runId: string): Promise<RunDto> {
            return http.request(`/runs/${encodeURIComponent(runId)}`);
        },

        /** 向服务端发起取消；返回体中的 status 反映受理结果。 */
        cancelRun(runId: string): Promise<{ status: string }> {
            return http.request(`/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" });
        },

        /** 中断恢复：提交用户决策等 ResumeRunRequest 载荷后继续执行。 */
        resumeRun(runId: string, input: ResumeRunRequest): Promise<RunDto> {
            return http.request(`/runs/${encodeURIComponent(runId)}/resume`, {
                method: "POST",
                body: JSON.stringify(input),
            });
        },

        /** 按 referenceId 拉取 Evidence；权限与脱敏由服务端按当前 Bearer 主体执行。 */
        resolveEvidence(referenceId: string): Promise<EvidenceDto> {
            return http.request(`/evidence/${encodeURIComponent(referenceId)}`);
        },
    };
}
