/** 会话运行、历史恢复与持久化。 */

import {
    runCommentaryValueSchema,
    attachmentReadValueSchema,
    assistantViewSchema,
    type AssistantEvent,
} from "@assistant/contracts";
import { MCP_AUTH_REQUIRED_MESSAGE } from "../../../shared/errors.js";
import type { MessageRecord, RunRecord } from "../persistence/store.js";

/** 从已排序的公开生命周期时间戳计算耗时，响应只返回数值。 */
function runDurationMs(events: readonly AssistantEvent[]): number | undefined {
    const start = events.find((event) => event.type === "run.started");
    if (!start) return undefined;

    const end = events.find(
        (event) =>
            event.sequence > start.sequence &&
            (event.type === "run.completed" ||
                event.type === "run.failed" ||
                event.type === "run.cancelled" ||
                event.type === "run.interrupted"),
    );
    if (!end) return undefined;

    const duration = Date.parse(end.timestamp) - Date.parse(start.timestamp);
    return Number.isSafeInteger(duration) && duration >= 0 ? duration : undefined;
}

/** Only public execution metadata; never return arbitrary persisted event payloads. */
export function publicExecutionEvents(events: readonly AssistantEvent[]): AssistantEvent[] {
    return events.flatMap<AssistantEvent>((event) => {
        if (event.type === "run.commentary") {
            const value = runCommentaryValueSchema.safeParse(event.data);
            return value.success ? [{ ...event, data: value.data }] : [];
        }
        if (event.type === "attachment.read") {
            const value = attachmentReadValueSchema.safeParse(event.data);
            return value.success ? [{ ...event, data: value.data }] : [];
        }

        const fields = event.type.startsWith("tool.")
            ? ["toolCallId", "toolName"]
            : event.type.startsWith("subagent.")
              ? ["namespace"]
              : [];
        if (fields.length === 0) return [];
        const data: Record<string, string> = {};
        for (const field of fields) {
            const value = event.data[field];
            if (typeof value !== "string" || value.length === 0) return [];
            data[field] = value;
        }
        return [{ ...event, data }];
    });
}

/** 恢复消息历史。 */
export function restoreMessageHistory(
    messages: readonly MessageRecord[],
    runs: readonly RunRecord[],
    events: readonly AssistantEvent[],
    lineageRuns: readonly RunRecord[] = runs,
): MessageRecord[] {
    const eventsByRun = new Map<string, AssistantEvent[]>();
    for (const event of events) {
        const group = eventsByRun.get(event.runId) ?? [];
        group.push(event);
        eventsByRun.set(event.runId, group);
    }
    const runsById = new Map(runs.map((run) => [run.id, run]));
    const lineageById = new Map(lineageRuns.map((run) => [run.id, run]));
    const assistantRuns = new Set(
        messages.filter((m) => m.role === "assistant").map((m) => m.runId),
    );
    const result: MessageRecord[] = [...messages];
    // Failures, cancellations and interrupts may have no assistant text at all.
    for (const run of runs) {
        if (assistantRuns.has(run.id)) continue;
        result.push({
            id: `execution:${run.id}`,
            sessionId: run.sessionId,
            runId: run.id,
            role: "assistant",
            content: "",
            evidenceRefs: [],
            createdAt: run.createdAt,
        });
    }
    const runOrder = new Map(runs.map((run, index) => [run.id, index]));
    result.sort((a, b) => (runOrder.get(a.runId) ?? -1) - (runOrder.get(b.runId) ?? -1));
    return result.map((message) => {
        if (message.role !== "assistant") return message;
        const runEvents = (eventsByRun.get(message.runId) ?? []).sort(
            (a, b) => a.sequence - b.sequence,
        );
        const run = runsById.get(message.runId);
        const duration = runDurationMs(runEvents);
        // Resume lineage is authoritative Run metadata, never a cached message claim.
        const { resumedFromRunId: storedParent, ...messageFields } = message;
        void storedParent;
        return {
            ...messageFields,
            // 按已保存的错误码恢复实时提示，避免将任意异常正文暴露给历史接口。
            ...(run?.status === "failed" && run.errorCode === "MCP_AUTH_REQUIRED"
                ? { content: MCP_AUTH_REQUIRED_MESSAGE }
                : {}),
            ...(run ? { runStatus: run.status } : {}),
            ...(duration === undefined ? {} : { runDurationMs: duration }),
            ...(run?.resumedFromRunId &&
            lineageById.get(run.resumedFromRunId)?.sessionId === run.sessionId &&
            lineageById.get(run.resumedFromRunId)?.tenantId === run.tenantId
                ? { resumedFromRunId: run.resumedFromRunId }
                : {}),
            executionEvents: publicExecutionEvents(runEvents),
            executionRecorded: runEvents.length > 0,
            views: runEvents.flatMap((event) => {
                if (event.type !== "view.created") return [];
                const parsed = assistantViewSchema.safeParse(event.data);
                return parsed.success ? [parsed.data] : [];
            }),
        };
    });
}
