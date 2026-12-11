/** 订阅 Run 的 SSE 端点，按帧解析 data 行并用契约 schema 校验事件。 */

import type { HttpClient } from "../client/http-client.js";

/**
 * 从指定 Run 路径拉取 text/event-stream。
 *
 * 使用 http.fetch 而非 request()，以便 accept 为 event-stream 且不强制 JSON 响应体。
 *
 * @param path - 平台 Assistant 事件或 AG-UI 事件子路径。
 * @param cursor - 写入 Last-Event-ID 请求头，供断线续传。
 * @param schema - 解析 JSON 后的契约校验（如 assistantEventSchema）。
 */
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

    // 流式响应必须有 body；错误体仍走 throwResponse 统一格式。
    if (!response.ok || response.body === null) await http.throwResponse(response);

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
        const { value, done } = await reader.read();

        // 按 SSE 空行分隔帧；未完成帧留在 buffer 等待下次 read。
        buffer += decoder.decode(value, { stream: !done });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
            // 仅拼接 data: 行；event/id 等字段由服务端约定在 data JSON 内表达。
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
