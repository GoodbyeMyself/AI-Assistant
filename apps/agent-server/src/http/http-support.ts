/** HTTP 共享请求处理、安全响应、SSE 与按入口实例持有的限流器。 */
import { ServiceError } from "../shared/errors.js";

const JSON_HEADERS = {
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
};

/** 构造带安全头的 JSON Response。 */
export function json(body: unknown, status = 200, headers?: Record<string, string>): Response {
    return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
}

/** 流式读取 JSON 请求体，上限 64KiB。 */
export async function body(request: Request): Promise<unknown> {
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > 64 * 1024)
        throw new ServiceError("PAYLOAD_TOO_LARGE", "Request body is too large.", 413);
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = request.body?.getReader();
    try {
        while (reader) {
            const result = await reader.read();
            if (result.done) break;
            const bytes: unknown = result.value;
            if (!(bytes instanceof Uint8Array))
                throw new ServiceError("INVALID_REQUEST_BODY", "Invalid request body.", 400);
            size += bytes.byteLength;
            if (size > 64 * 1024)
                throw new ServiceError("PAYLOAD_TOO_LARGE", "Request body is too large.", 413);
            chunks.push(bytes);
        }
    } finally {
        await reader?.cancel().catch(() => undefined);
        reader?.releaseLock();
    }
    const text = Buffer.concat(chunks).toString("utf8");
    if (text.length === 0) return {};
    try {
        return JSON.parse(text) as unknown;
    } catch {
        throw new ServiceError("INVALID_JSON", "Request body must be valid JSON.", 400);
    }
}

/** 单条 SSE 帧：id、event、data 三行格式。 */
export function sseFrame(eventId: string, eventType: string, data: unknown): string {
    return `id: ${eventId}\nevent: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** 将 AsyncGenerator 封装为 text/event-stream Response，取消时触发 onCancel。 */
export function eventStreamResponse<T>(
    events: AsyncGenerator<T>,
    serialize: (event: T) => string,
    onCancel?: () => void | Promise<void>,
): Response {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
        /** 启动当前状态。 */
        async start(controller) {
            try {
                for await (const event of events)
                    controller.enqueue(encoder.encode(serialize(event)));
                controller.close();
            } catch (error) {
                controller.error(error);
            }
        },

        /** 取消当前状态。 */
        async cancel() {
            try {
                await onCancel?.();
            } finally {
                await events.return(undefined);
            }
        },
    });
    return new Response(stream, {
        status: 200,
        headers: {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
        },
    });
}

export class FixedWindowRateLimiter {
    readonly #counts = new Map<string, { window: number; count: number }>();

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly limit = 100,
        private readonly windowMs = 60_000,
    ) {}

    /** 检查当前状态。 */
    check(key: string): boolean {
        const window = Math.floor(Date.now() / this.windowMs);
        for (const [storedKey, value] of this.#counts)
            if (value.window !== window) this.#counts.delete(storedKey);
        if (!this.#counts.has(key) && this.#counts.size >= 10000) return false;
        const current = this.#counts.get(key);
        if (current === undefined || current.window !== window) {
            this.#counts.set(key, { window, count: 1 });
            return true;
        }
        current.count += 1;
        return current.count <= this.limit;
    }
}
