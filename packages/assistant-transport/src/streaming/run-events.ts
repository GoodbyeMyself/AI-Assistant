/** Run 的 Assistant 与 AG-UI 事件流订阅，含去重、终态判定与有限次重连。 */

import { streamEvents } from "./sse.js";
import {
    agUiEventSchema,
    assistantEventSchema,
    getAgUiEventCursor,
    type AgUiEvent,
    type AssistantEvent,
} from "@assistant/contracts";

import type { RunDto } from "../types/resources.js";

import type { HttpClient } from "../client/http-client.js";

/** Run 进入这些状态后，SSE 断线不再重连。 */
const terminalStatuses = new Set(["interrupted", "completed", "failed", "cancelled"]);

/**
 * 封装 watchRun / watchRunAgUi。
 *
 * @param getRun - 断线或 stream 异常时拉取最新 Run 状态，避免对已结束 Run 无限重连。
 * @param reconnectAttempts - 单次 watch 会话内允许的重试次数（不含首次连接）。
 */
export function createStreamingClient(
    http: HttpClient,
    getRun: (runId: string) => Promise<RunDto>,
    reconnectAttempts: number,
) {
    return {
        /**
         * 订阅平台 AssistantEvent（/runs/:id/events）。
         * 正常结束：收到 run.* 终态（除 run.started）或 SSE 自然关闭。
         */
        async *watchRun(runId: string, signal?: AbortSignal): AsyncGenerator<AssistantEvent> {
            let cursor: string | undefined;
            let attempt = 0;
            const seen = new Set<string>();

            while (!signal?.aborted) {
                try {
                    for await (const event of streamEvents(
                        http,
                        runId,
                        "events",
                        cursor,
                        assistantEventSchema,
                        signal,
                    )) {
                        cursor = event.eventId;

                        // 重连时 Last-Event-ID 续传可能重复推送，seen 保证 UI 只处理一次。
                        if (seen.has(event.eventId)) continue;

                        seen.add(event.eventId);
                        yield event;

                        // run.started 后仍有 run.completed 等；仅 started 不算终态。
                        if (event.type.startsWith("run.") && event.type !== "run.started") return;
                    }

                    // 服务端关闭连接且未收到终态事件时正常退出（例如 Run 已结束）。
                    return;
                } catch (error) {
                    if (signal?.aborted) return;

                    const run = await getRun(runId);

                    // Run 已结束则不再重连，避免对已归档流无限拉取。
                    if (terminalStatuses.has(run.status)) return;

                    if (attempt >= reconnectAttempts) throw error;

                    attempt += 1;
                }
            }
        },

        /**
         * 订阅 AG-UI 事件（/runs/:id/ag-ui/events）。
         * 游标由 getAgUiEventCursor 提取，与 Assistant 侧的 eventId 字段不同。
         */
        async *watchRunAgUi(runId: string, signal?: AbortSignal): AsyncGenerator<AgUiEvent> {
            let cursor: string | undefined;
            let attempt = 0;
            const seen = new Set<string>();

            while (!signal?.aborted) {
                try {
                    for await (const event of streamEvents(
                        http,
                        runId,
                        "ag-ui/events",
                        cursor,
                        agUiEventSchema,
                        signal,
                    )) {
                        cursor = getAgUiEventCursor(event);

                        if (seen.has(cursor)) continue;

                        seen.add(cursor);
                        yield event;

                        const eventType = String(event.type);

                        if (eventType === "RUN_FINISHED" || eventType === "RUN_ERROR") return;
                    }

                    return;
                } catch (error) {
                    if (signal?.aborted) return;

                    const run = await getRun(runId);

                    // 与 watchRun 相同：终态 Run 不再重连。
                    if (terminalStatuses.has(run.status)) return;

                    if (attempt >= reconnectAttempts) throw error;

                    attempt += 1;
                }
            }
        },
    };
}
