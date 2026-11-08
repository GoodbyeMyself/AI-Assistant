/** 中断平台对不响应 AbortSignal 的异步任务的等待，并消费迟到的完成或异常。 */

/** 等待任务或取消信号，结束后移除信号监听器。 */
export function waitForExecution<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        // 取消原因若已是 Error（含 AbortError）则原样传递，其余原因包装成 Error。
        const abort = () => {
            const reason: unknown = signal.reason;
            reject(reason instanceof Error ? reason : new Error("执行已取消。"));
        };
        signal.addEventListener("abort", abort, { once: true });
        // 同时注册两个回调，取消后迟到的拒绝也有接收者。
        void pending
            .then(resolve, reject)
            .finally(() => signal.removeEventListener("abort", abort));
        if (signal.aborted) abort();
    });
}

/** 逐次读取流，取消后尝试关闭迭代器，不继续等待卡住的 return()。 */
export async function* readExecution(
    stream: AsyncIterable<unknown>,
    signal: AbortSignal,
): AsyncGenerator<unknown> {
    const iterator = stream[Symbol.asyncIterator]();
    let completed = false;
    try {
        while (true) {
            signal.throwIfAborted();
            const next = await waitForExecution(iterator.next(), signal);
            if (next.done) {
                completed = true;
                return;
            }
            yield next.value;
        }
    } finally {
        if (!completed && iterator.return) {
            // 部分迭代器的 return 会等待未完成的 next，不能让关闭再次阻塞平台收尾。
            void Promise.resolve()
                .then(() => iterator.return!())
                .catch(() => undefined);
        }
    }
}
