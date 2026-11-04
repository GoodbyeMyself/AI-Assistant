/** 运行事件模块，负责 src/streaming 下的实现。 */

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

const terminalStatuses = new Set(["interrupted", "completed", "failed", "cancelled"]);

/** 创建Streaming客户端。 */
export function createStreamingClient(
    http: HttpClient,
    getRun: (runId: string) => Promise<RunDto>,
    reconnectAttempts: number,
) {
    return {
        /** 监听运行。 */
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
                        if (seen.has(event.eventId)) continue;
                        seen.add(event.eventId);
                        yield event;
                        if (event.type.startsWith("run.") && event.type !== "run.started") return;
                    }
                    return;
                } catch (error) {
                    if (signal?.aborted) return;
                    const run = await getRun(runId);
                    if (terminalStatuses.has(run.status)) return;
                    if (attempt >= reconnectAttempts) throw error;
                    attempt += 1;
                }
            }
        },

        /** 监听运行AG界面。 */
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
                    if (terminalStatuses.has(run.status)) return;
                    if (attempt >= reconnectAttempts) throw error;
                    attempt += 1;
                }
            }
        },
    };
}
