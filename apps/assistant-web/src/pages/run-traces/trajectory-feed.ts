/** 会话/执行轨迹元数据加载：四并发、分页、实时刷新与关闭代际隔离。 */
import type { RunTraceDetail, RunTracePage, RunTraceSummary } from "@assistant/contracts";

export type TrajectoryScope = { kind: "session" | "run"; id: string };
interface Reader {
    listRunTraces(query: { sessionId: string; cursor?: string }): Promise<RunTracePage>;
    getRunTrace(id: string, cursor?: string): Promise<RunTraceDetail>;
}

/** 只根据明确 HTTP 状态给出操作建议，绝不向界面透传服务端异常正文。 */
export function trajectoryFailureMessage(error: unknown): string {
    const status =
        error !== null && typeof error === "object" && "status" in error ? error.status : undefined;
    if (status === 401) return "登录状态已失效，请重新登录后查看轨迹。";
    if (status === 403) return "当前账号无权查看此轨迹，请联系平台管理员。";
    if (status === 404) return "轨迹记录不存在或已无法访问，请返回列表刷新。";
    if (status === 429) return "请求过于频繁，请稍后重试。";
    return "暂时无法读取轨迹，请稍后重试。";
}

/** 在同一作用域复用已结束记录，实时重新鉴权最新执行并更新活动步骤。 */
export class TrajectoryFeed {
    details: RunTraceDetail[] = [];
    busy = false;
    error: string | undefined;
    private live = false;
    private epoch = 0;
    private active = 0;
    private initialized = false;
    private cursor: string | undefined;
    private readonly summaries = new Map<string, RunTraceSummary>();
    private readonly polled = new Map<string, number>();
    private readonly queue: { start: () => void; cancel: () => void }[] = [];
    private readonly reader: Reader;
    private readonly changed: () => void;
    readonly scope: TrajectoryScope;

    constructor(scope: TrajectoryScope, reader: Reader, changed: () => void) {
        this.scope = scope;
        this.reader = reader;
        this.changed = changed;
    }

    get hasOlderExecutions() {
        return this.cursor !== undefined;
    }
    get historyComplete() {
        return this.initialized && !this.hasOlderExecutions;
    }
    get hasMoreSpans() {
        return this.details.some((detail) => detail.nextCursor !== undefined);
    }

    /** 挂载开启一代；StrictMode 重放不会让旧请求写回新代。 */
    start() {
        this.live = true;
    }

    /** 清除元数据，取消排队请求，执行中的响应也不能重新发布。 */
    dispose() {
        this.live = false;
        this.epoch++;
        this.busy = false;
        this.details = [];
        this.summaries.clear();
        this.polled.clear();
        this.cursor = undefined;
        this.initialized = false;
        this.error = undefined;
        for (const job of this.queue.splice(0)) job.cancel();
    }

    /** 所有元数据 HTTP 共用四个槽，旧代在途请求也计入并发限制。 */
    private request<T>(operation: () => Promise<T>): Promise<T> {
        const epoch = this.epoch;
        return new Promise<T>((resolve, reject) => {
            if (!this.live) {
                reject(new Error("Closed trajectory"));
                return;
            }
            this.queue.push({
                cancel: () => reject(new Error("Closed trajectory")),
                start: () => {
                    this.active++;
                    void Promise.resolve()
                        .then(() => {
                            if (!this.live || epoch !== this.epoch)
                                throw new Error("Closed trajectory");
                            return operation();
                        })
                        .then(resolve, reject)
                        .finally(() => {
                            this.active--;
                            this.drain();
                        });
                },
            });
            this.drain();
        });
    }

    /** 关闭后不启动剩余队列，重新挂载后继续复用并发槽。 */
    private drain() {
        while (this.live && this.active < 4 && this.queue.length) this.queue.shift()!.start();
    }

    /** 刷新已加载页的活动/尾部位置，不把首屏响应覆盖成历史分页丢失。 */
    private async readDetail(id: string): Promise<RunTraceDetail> {
        const epoch = this.epoch;
        const old = this.details.find((detail) => detail.run.id === id);
        const first = await this.request(() => this.reader.getRunTrace(id));
        if (!this.live || epoch !== this.epoch) throw new Error("Closed trajectory");
        if (
            first.run.id !== id ||
            (this.scope.kind === "session" && first.run.sessionId !== this.scope.id) ||
            first.run.sessionStatus === "deleted" ||
            first.spans.some((span) => span.runId !== id)
        )
            throw new Error("Invalid trace scope");
        if (!old || !first.nextCursor || old.spans.length <= 100) return first;
        const offsets = new Set<number>([Math.floor((old.spans.length - 1) / 100) * 100]);
        old.spans.forEach((span, index) => {
            if (span.status === "running") offsets.add(Math.floor(index / 100) * 100);
        });
        offsets.delete(0);
        const pages = await Promise.all(
            [...offsets]
                .sort((a, b) => a - b)
                .map((offset) => this.request(() => this.reader.getRunTrace(id, String(offset)))),
        );
        if (
            pages.some(
                (page) =>
                    page.run.id !== id ||
                    page.run.sessionId !== first.run.sessionId ||
                    page.spans.some((span) => span.runId !== id),
            )
        )
            throw new Error("Invalid trace page");
        const tail = pages.at(-1) ?? first;
        const spans = [
            ...new Map(
                [...old.spans, ...first.spans, ...pages.flatMap((page) => page.spans)].map(
                    (span) => [span.id, span],
                ),
            ).values(),
        ].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
        const base = { ...first };
        delete base.nextCursor;
        return {
            ...base,
            spans,
            canReadContent: first.canReadContent && pages.every((page) => page.canReadContent),
            ...(tail.nextCursor ? { nextCursor: tail.nextCursor } : {}),
        };
    }

    /** 读取最新执行；会话历史用 keyset 游标追加，空结果或失败立即清除旧内容的挂载依据。 */
    async refresh(older = false): Promise<void> {
        if (!this.live || this.busy || (older && !this.cursor)) return;
        const epoch = this.epoch;
        this.busy = true;
        this.error = undefined;
        this.changed();
        try {
            let work: string[];
            if (this.scope.kind === "run") work = [this.scope.id];
            else {
                const page = await this.request(() =>
                    this.reader.listRunTraces({
                        sessionId: this.scope.id,
                        ...(older && this.cursor ? { cursor: this.cursor } : {}),
                    }),
                );
                if (!this.live || epoch !== this.epoch) return;
                if (
                    page.items.some(
                        (run) => run.sessionId !== this.scope.id || run.sessionStatus === "deleted",
                    )
                )
                    throw new Error("Invalid session scope");
                const overlap = page.items.some((run) => this.summaries.has(run.id));
                if (!older && !page.items.length) {
                    this.summaries.clear();
                    this.details = [];
                }
                if (!this.initialized || older || (!overlap && page.nextCursor))
                    this.cursor = page.nextCursor;
                if (!page.items.length && !older) this.cursor = undefined;
                this.initialized = true;
                for (const run of page.items) this.summaries.set(run.id, run);
                const latest = [...this.summaries.values()].sort(
                    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
                )[0];
                // 最新执行每次重新鉴权，活动执行持续刷新，已结束历史最多复用三十秒。
                work = [...this.summaries.values()]
                    .filter(
                        (run) =>
                            run.id === latest?.id ||
                            !this.details.some((detail) => detail.run.id === run.id) ||
                            run.status === "queued" ||
                            run.status === "running" ||
                            Date.now() - (this.polled.get(run.id) ?? 0) >= 30_000,
                    )
                    .map((run) => run.id);
            }
            const fresh = await Promise.all(work.map((id) => this.readDetail(id)));
            if (!this.live || epoch !== this.epoch) return;
            const next = new Map(this.details.map((detail) => [detail.run.id, detail]));
            for (const detail of fresh) {
                next.set(detail.run.id, detail);
                this.polled.set(detail.run.id, Date.now());
                if (this.scope.kind === "session") this.summaries.set(detail.run.id, detail.run);
            }
            this.details = [...next.values()].sort(
                (a, b) =>
                    a.run.createdAt.localeCompare(b.run.createdAt) ||
                    a.run.id.localeCompare(b.run.id),
            );
            this.initialized = true;
        } catch (error) {
            if (this.live && epoch === this.epoch) {
                this.details = [];
                this.summaries.clear();
                this.polled.clear();
                this.cursor = undefined;
                this.initialized = false;
                this.error = trajectoryFailureMessage(error);
            }
        } finally {
            if (this.live && epoch === this.epoch) {
                this.busy = false;
                this.changed();
            }
        }
    }

    /** 每次追加一个真实执行的步骤页，保留该执行独立游标与正文归属。 */
    async moreSpans(): Promise<void> {
        if (!this.live || this.busy) return;
        const detail = this.details.find((item) => item.nextCursor);
        if (!detail?.nextCursor) return;
        const epoch = this.epoch;
        this.busy = true;
        this.changed();
        try {
            const page = await this.request(() =>
                this.reader.getRunTrace(detail.run.id, detail.nextCursor),
            );
            if (!this.live || epoch !== this.epoch) return;
            if (
                page.run.id !== detail.run.id ||
                page.run.sessionId !== detail.run.sessionId ||
                page.run.sessionStatus === "deleted" ||
                page.spans.some((span) => span.runId !== detail.run.id)
            )
                throw new Error("Invalid page");
            const merged = {
                ...page,
                canReadContent: detail.canReadContent && page.canReadContent,
                spans: [
                    ...new Map(
                        [...detail.spans, ...page.spans].map((span) => [span.id, span]),
                    ).values(),
                ],
            };
            this.details = this.details.map((item) =>
                item.run.id === merged.run.id ? merged : item,
            );
        } catch (error) {
            if (this.live && epoch === this.epoch) {
                this.details = [];
                this.error = trajectoryFailureMessage(error);
            }
        } finally {
            if (this.live && epoch === this.epoch) {
                this.busy = false;
                this.changed();
            }
        }
    }
}
