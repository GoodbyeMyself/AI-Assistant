/** HTTP 请求与可信身份处理。 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";

class NodeRequestError extends Error {
    /** 初始化实例依赖与状态。 */
    constructor(
        readonly code: string,
        readonly status: number,
        message: string,
    ) {
        super(message);
    }
}

/** Backpressure without buffering the full upload. Cancelling drains HTTP input so errors can return. */
function requestStream(request: IncomingMessage): ReadableStream<Uint8Array> {
    /** 移除 Node 请求监听器，避免 stream 关闭后泄漏。 */
    let detach = () => {};
    return new ReadableStream<Uint8Array>({
        /** 启动当前状态。 */
        start(controller) {
            request.pause();

            /** 响应数据。 */
            const onData = (chunk: Buffer) => {
                controller.enqueue(chunk);
                request.pause();
            };

            /** 响应结束。 */
            const onEnd = () => {
                detach();
                controller.close();
            };

            /** 响应错误。 */
            const onError = () => {
                detach();
                controller.error(new Error("Request interrupted"));
            };
            detach = () => {
                request.off("data", onData);
                request.off("end", onEnd);
                request.off("error", onError);
                request.off("aborted", onError);
            };
            request.on("data", onData);
            request.once("end", onEnd);
            request.once("error", onError);
            request.once("aborted", onError);
        },

        /** 下游拉取时恢复 HTTP 请求体读取（背压）。 */
        pull() {
            request.resume();
        },

        /** 取消当前状态。 */
        cancel() {
            detach();
            request.resume();
        },
    });
}

/** 分发当前状态。 */
async function dispatch(
    request: IncomingMessage,
    response: ServerResponse,
    handler: (request: Request) => Promise<Response>,
): Promise<void> {
    try {
        const headers = new Headers();
        for (const [name, value] of Object.entries(request.headers)) {
            if (Array.isArray(value)) for (const item of value) headers.append(name, item);
            else if (value !== undefined) headers.set(name, value);
        }
        const host = headers.get("host") ?? "127.0.0.1";
        const hasBody = request.method !== "GET" && request.method !== "HEAD";
        const abort = new AbortController();

        /** 响应Aborted。 */
        const onAborted = () => abort.abort();
        request.once("aborted", onAborted);
        const webRequest = new Request(`http://${host}${request.url ?? "/"}`, {
            method: request.method ?? "GET",
            headers,
            signal: abort.signal,
            ...(hasBody ? { body: requestStream(request), duplex: "half" } : {}),
        });
        const webResponse = await handler(webRequest);
        request.off("aborted", onAborted);
        if (webRequest.body && !webRequest.body.locked)
            await webRequest.body.cancel().catch(() => undefined);
        response.statusCode = webResponse.status;
        webResponse.headers.forEach((value, name) => response.setHeader(name, value));
        if (webResponse.body === null) {
            response.end();
            return;
        }
        const reader = webResponse.body.getReader();
        let disconnected = false;
        let cancellation: Promise<void> | undefined;

        /** 取消Reader。 */
        const cancelReader = () => {
            if (response.writableEnded) return;
            disconnected = true;
            cancellation ??= reader.cancel("HTTP client disconnected");
        };
        response.once("close", cancelReader);
        try {
            while (!disconnected) {
                const result = await reader.read();
                if (result.done) break;
                if (result.value !== undefined && !response.destroyed)
                    response.write(Buffer.from(result.value));
            }
            if (!response.destroyed) response.end();
            await cancellation;
        } finally {
            response.off("close", cancelReader);
        }
    } catch (error) {
        const safe =
            error instanceof NodeRequestError
                ? error
                : new NodeRequestError("INTERNAL_ERROR", 500, "An internal error occurred.");
        response.statusCode = safe.status;
        response.setHeader("content-type", "application/json; charset=utf-8");
        response.end(
            JSON.stringify({ code: safe.code, message: safe.message, traceId: randomUUID() }),
        );
    }
}

/** 创建节点HTTP服务端。 */
export function createNodeHttpServer(handler: (request: Request) => Promise<Response>): Server {
    const server = createServer(
        { headersTimeout: 15000, requestTimeout: 180000, maxHeaderSize: 16384 },
        (request, response) => {
            void dispatch(request, response, handler);
        },
    );
    server.keepAliveTimeout = 5000;
    return server;
}
