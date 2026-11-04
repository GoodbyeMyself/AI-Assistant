/** SSE模块，负责 src/streaming 下的实现。 */

import type { HttpClient } from "../client/http-client.js";

/** 提供流事件。 */
export async function* streamEvents<T>(
    http: HttpClient,
    runId: string,
    path: "events" | "ag-ui/events",
    cursor: string | undefined,
    schema: { parse(value: unknown): T },
    signal: AbortSignal | undefined,
): AsyncGenerator<T> {
    const token = await http.credential();
    const response = await http.fetch(`${http.baseUrl}/runs/${encodeURIComponent(runId)}/${path}`, {
        headers: {
            authorization: `Bearer ${token}`,
            accept: "text/event-stream",
            ...(cursor === undefined ? {} : { "last-event-id": cursor }),
        },
        ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok || response.body === null) await http.throwResponse(response);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
            const data = frame
                .split(/\r?\n/)
                .filter((line) => line.startsWith("data:"))
                .map((line) => line.slice(5).trimStart())
                .join("\n");
            if (data.length > 0) yield schema.parse(JSON.parse(data) as unknown);
        }
        if (done) break;
    }
}
