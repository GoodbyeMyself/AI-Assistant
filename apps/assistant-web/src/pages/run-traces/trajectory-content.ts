/** 正文读取的有界并发与 Run 生命周期缓存，关闭后不再发布旧响应。 */
import type { RunTraceSpan } from "@assistant/contracts";
import type { TraceBodies } from "./trajectory-model.js";

type Side = "input" | "output";
type Reader = (spanId: string, side: Side) => Promise<{ value: unknown }>;
export class TraceContentLoader {
    bodies: TraceBodies = {};
    errors: Record<string, string> = {};
    readonly pending = new Map<string, Promise<void>>();
    private queue: { start: () => void; cancel: () => void }[] = [];
    private active = 0;
    private epoch = 0;
    private live = false;
    private spans: Map<string, RunTraceSpan> | undefined;
    private readonly digests = new Map<string, string | undefined>();
    private readonly readContent: Reader;
    private readonly changed: () => void;
    constructor(readContent: Reader, changed: () => void) {
        this.readContent = readContent;
        this.changed = changed;
    }

    /** 每次挂载开始新一代；可安全应对 React StrictMode 的效果重放。 */
    start() {
        this.live = true;
    }

    /** 清空排队任务和内容，执行中的 HTTP 返回也不能进入新的页面代际。 */
    dispose() {
        this.live = false;
        this.epoch++;
        for (const job of this.queue.splice(0)) job.cancel();
        this.pending.clear();
        this.bodies = {};
        this.errors = {};
        this.spans = undefined;
        this.digests.clear();
    }

    /** 元数据过期或正文摘要变化时淘汰缓存，正在返回的旧快照也不能重新写入。 */
    reconcile(spans: readonly RunTraceSpan[]) {
        this.spans = new Map(spans.map((span) => [span.id, span]));
        let changed = false;
        const next: TraceBodies = {};
        for (const [id, body] of Object.entries(this.bodies)) {
            const current = this.spans.get(id);
            const copy = { ...body };
            for (const side of ["input", "output"] as const) {
                if (
                    Object.hasOwn(copy, side) &&
                    (current?.[side]?.state !== "captured" ||
                        this.digests.get(id + ":" + side) !== current[side]?.digest)
                ) {
                    delete copy[side];
                    this.digests.delete(id + ":" + side);
                    changed = true;
                }
            }
            if (Object.keys(copy).length) next[id] = copy;
        }
        if (changed) {
            this.bodies = next;
            this.changed();
        }
    }

    /** 同一侧请求去重；最多四个在途请求，错误只保留受控提示。 */
    read(span: RunTraceSpan, side: Side, retry = false): Promise<void> {
        if (!this.live || span[side]?.state !== "captured") return Promise.resolve();
        const key = span.id + ":" + side;
        const existing = this.pending.get(key);
        if (existing) return existing;
        if (!retry && (Object.hasOwn(this.bodies[span.id] ?? {}, side) || this.errors[key]))
            return Promise.resolve();
        const epoch = this.epoch;
        let resolve!: () => void;
        const promise = new Promise<void>((done) => {
            resolve = done;
        });
        this.pending.set(key, promise);
        delete this.errors[key];
        const cancel = () => {
            if (this.pending.get(key) === promise) this.pending.delete(key);
            resolve();
        };
        this.queue.push({
            cancel,
            start: () => {
                this.active++;
                void Promise.resolve()
                    .then(() => {
                        if (!this.live || epoch !== this.epoch)
                            throw new Error("Closed trajectory");
                        return this.readContent(span.id, side);
                    })
                    .then((result) => {
                        const current = this.spans?.get(span.id)?.[side];
                        if (
                            this.live &&
                            epoch === this.epoch &&
                            (!this.spans ||
                                (current?.state === "captured" &&
                                    current.digest === span[side]?.digest))
                        ) {
                            this.digests.set(key, span[side]?.digest);
                            this.bodies = {
                                ...this.bodies,
                                [span.id]: { ...this.bodies[span.id], [side]: result.value },
                            };
                        }
                    })
                    .catch(() => {
                        if (this.live && epoch === this.epoch)
                            this.errors = {
                                ...this.errors,
                                [key]: "快照读取失败，可能权限、期限或存储状态已变化。",
                            };
                    })
                    .finally(() => {
                        this.active--;
                        cancel();
                        if (this.live && epoch === this.epoch) this.changed();
                        this.drain();
                    });
            },
        });
        this.changed();
        this.drain();
        return promise;
    }

    /** 队列只在当前代际存活时启动，选择跳转不会造成无界请求并发。 */
    private drain() {
        while (this.live && this.active < 4 && this.queue.length) this.queue.shift()!.start();
    }
}
