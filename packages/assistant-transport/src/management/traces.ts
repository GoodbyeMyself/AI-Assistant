/** Run 追踪运维、归档、密钥轮换与保留策略的 REST 客户端。 */

import type {
    RunTracePage,
    RunTraceDetail,
    EvaluationCase,
    EvaluationCommand,
    EvaluationDetail,
    EvaluationPage,
    EvaluationRecord,
    EvaluationExperiment,
    EvaluationSet,
    EvaluationSetCommand,
    EvaluationSetDetail,
    EvaluationStatus,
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

import { AssistantApiError } from "../client/errors.js";
import type { HttpClient } from "../client/http-client.js";

/**
 * 创建追踪 API 门面。
 * /trace-operations/* 面向运维与归档；/run-traces/* 面向 Run 级治理与查询。
 */
export function createTracesClient(http: HttpClient) {
    return {
        startEvaluationExperiment(input: { setId: string; version: number; requestId: string }) {
            return http.request<{ id: string }>("/run-evaluation/experiments", {
                method: "POST",
                body: JSON.stringify(input),
            });
        },

        getEvaluationExperiment(id: string) {
            return http.request<EvaluationExperiment>(
                `/run-evaluation/experiments?${new URLSearchParams({ id })}`,
            );
        },
        listEvaluationSets(cursor?: string) {
            const query = new URLSearchParams();
            if (cursor) query.set("cursor", cursor);
            return http.request<EvaluationPage<EvaluationSet>>(`/run-evaluation/sets?${query}`);
        },

        getEvaluationSet(id: string, version?: number) {
            const query = new URLSearchParams({ id });
            if (version !== undefined) query.set("version", String(version));
            return http.request<EvaluationSetDetail>(`/run-evaluation/sets?${query}`);
        },

        writeEvaluationSet(command: EvaluationSetCommand) {
            return http.request<{ id: string }>("/run-evaluation/sets", {
                method: "POST",
                body: JSON.stringify(command),
            });
        },
        /** 分页查询用例。 */
        listEvaluationCases(status?: EvaluationStatus, cursor?: string) {
            const query = new URLSearchParams();
            if (status) query.set("status", status);
            if (cursor) query.set("cursor", cursor);
            return http.request<EvaluationPage<EvaluationCase>>(`/run-evaluation?${query}`);
        },

        /** 查询用例详情。 */
        getEvaluationCase(caseId: string) {
            return http.request<EvaluationDetail>(
                `/run-evaluation?${new URLSearchParams({ caseId })}`,
            );
        },

        /** 分页查询评测记录。 */
        listEvaluationRecords(caseId?: string, cursor?: string) {
            const query = new URLSearchParams({ view: "records" });
            if (caseId) query.set("caseId", caseId);
            if (cursor) query.set("cursor", cursor);
            return http.request<EvaluationPage<EvaluationRecord>>(`/run-evaluation?${query}`);
        },

        /** 提交用例或记录变更。 */
        writeEvaluation(command: EvaluationCommand) {
            return http.request<{ id: string } | EvaluationRecord>("/run-evaluation", {
                method: "POST",
                body: JSON.stringify(command),
            });
        },
        // --- trace-operations：策略、指标与告警 ---

        /** 读取追踪运维策略。 */
        traceOperationsPolicy(): Promise<TraceOperationsPolicy> {
            return http.request("/trace-operations/policy");
        },

        /** 按 ISO 时间范围查询指标；from/to 写入查询串。 */
        traceMetrics(from?: string, to?: string): Promise<TraceMetrics> {
            const q = new URLSearchParams();

            if (from) q.set("from", from);
            if (to) q.set("to", to);

            return http.request(`/trace-operations/metrics?${q}`);
        },

        /** 列出活动告警；truncated 表示结果被截断。 */
        traceAlerts(): Promise<{ items: TraceAlert[]; truncated: boolean }> {
            return http.request("/trace-operations/alerts");
        },

        /** 确认单条告警。 */
        acknowledgeTraceAlert(id: string): Promise<{ status: string }> {
            return http.request(`/trace-operations/alerts/${encodeURIComponent(id)}/ack`, {
                method: "POST",
            });
        },

        /** 触发服务端重新评估告警健康度。 */
        evaluateTraceAlerts(): Promise<{ healthy: boolean }> {
            return http.request("/trace-operations/evaluate", { method: "POST" });
        },

        // --- trace-operations：归档 ---

        /** 游标分页列出历史归档。 */
        traceArchives(
            cursor?: string,
        ): Promise<{ items: TraceArchive[]; nextCursor?: string; total?: number }> {
            return http.request(
                `/trace-operations/archives${cursor ? "?cursor=" + encodeURIComponent(cursor) : ""}`,
            );
        },

        /** 为指定 Run 创建归档；requestId 供幂等。 */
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

        /** 下载归档文档 payload。 */
        downloadTraceArchive(id: string): Promise<unknown> {
            return http.request(`/trace-operations/archives/${encodeURIComponent(id)}/document`);
        },

        /** purge 请求体携带 confirm=id，与服务端二次确认约定一致。 */
        purgeTraceArchive(id: string): Promise<{ status: string }> {
            return http.request(`/trace-operations/archives/${encodeURIComponent(id)}/purge`, {
                method: "POST",
                body: JSON.stringify({ confirm: id }),
            });
        },

        /** 对归档执行密钥或封装轮换。 */
        rotateTraceArchive(id: string): Promise<TraceArchive> {
            return http.request(`/trace-operations/archives/${encodeURIComponent(id)}/rotate`, {
                method: "POST",
            });
        },

        // --- trace-operations：加密密钥轮换 ---

        /** 列出追踪加密密钥清单。 */
        traceKeyInventory(): Promise<TraceKeyInventory> {
            return http.request("/trace-operations/keys");
        },

        /** 预览密钥轮换影响范围与确认摘要。 */
        prepareTraceRotation(): Promise<TraceRotationPlan> {
            return http.request("/trace-operations/keys/preview", { method: "POST" });
        },

        /** 执行轮换计划；confirmationDigest 来自 preview。 */
        executeTraceRotation(
            id: string,
            confirmationDigest: string,
        ): Promise<{ rotatedSpans: number }> {
            return http.request(`/trace-operations/keys/${encodeURIComponent(id)}/execute`, {
                method: "POST",
                body: JSON.stringify({ confirmationDigest }),
            });
        },

        // --- run-traces：保留治理与 Run 级查询 ---

        /** 读取 run-traces 治理与脱敏策略。 */
        traceGovernancePolicy(): Promise<TraceGovernancePolicy> {
            return http.request("/run-traces/policy");
        },

        /** 预览保留期到期数据的清理计划。 */
        previewTraceCleanup(): Promise<TraceCleanupPlan> {
            return http.request("/run-traces/retention/preview", { method: "POST" });
        },

        /** 执行清理；confirmationDigest 来自 preview。 */
        executeTraceCleanup(id: string, confirmationDigest: string): Promise<TraceCleanupResult> {
            return http.request(`/run-traces/retention/${encodeURIComponent(id)}/execute`, {
                method: "POST",
                body: JSON.stringify({ confirmationDigest }),
            });
        },

        /** 导出单次 Run 的追踪包，可选包含 span 内容。 */
        exportRunTrace(id: string, includeContent: boolean): Promise<TraceExportDocument> {
            return http.request(`/run-traces/${encodeURIComponent(id)}/export`, {
                method: "POST",
                body: JSON.stringify({ includeContent }),
            });
        },

        /** 分页索引 Run 追踪；可按 sessionId 过滤。 */
        async listRunTraces(
            query: {
                cursor?: string;
                sessionId?: string;
                groupBy?: "session";
                includeTotal?: boolean;
                sessionName?: string;
            } = {},
        ): Promise<RunTracePage> {
            const params = new URLSearchParams();

            if (query.cursor) params.set("cursor", query.cursor);
            if (query.sessionId) params.set("sessionId", query.sessionId);
            if (query.sessionName) params.set("sessionName", query.sessionName);
            if (query.groupBy) params.set("groupBy", query.groupBy);
            const pageUrl = `/run-traces?${params}`;
            if (!query.includeTotal) return http.request(pageUrl);

            params.set("includeTotal", "true");
            try {
                return await http.request(`/run-traces?${params}`);
            } catch (error) {
                // 独立更新前端时，旧后端可能尚未接受总数参数。
                if (
                    !(error instanceof AssistantApiError) ||
                    error.status !== 400 ||
                    error.code !== "INVALID_INPUT"
                )
                    throw error;
                return http.request(pageUrl);
            }
        },

        /** 获取 Run 追踪详情；cursor 用于 span 分页。 */
        getRunTrace(id: string, cursor?: string): Promise<RunTraceDetail> {
            return http.request(
                `/run-traces/${encodeURIComponent(id)}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
            );
        },

        /** 读取 span 的 input/output 侧内容；受 policyVersion 与 digest 约束。 */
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
