/** 运行追踪、归档与审计。 */

import type { TraceMetricGroup } from "@assistant/contracts";
export interface MetricSample {
    kind: "model" | "tool";
    name: string;
    status: string;
    startedAt: string;
    finishedAt?: string;
    usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
}

/** 对已排序样本做线性插值分位数。 */
const percentile = (values: number[], p: number): number | null => {
    if (!values.length) return null;
    const index = (values.length - 1) * p,
        lo = Math.floor(index),
        hi = Math.ceil(index);
    return values[lo]! + (values[hi]! - values[lo]!) * (index - lo);
};

/** 将内存中的 span 样本按 kind/name 聚合为 TraceMetricGroup。 */
export function aggregateMetrics(samples: MetricSample[]): TraceMetricGroup[] {
    const groups = new Map<string, MetricSample[]>();
    for (const sample of samples) {
        const key = JSON.stringify([sample.kind, sample.name]);
        const group = groups.get(key) ?? [];
        group.push(sample);
        groups.set(key, group);
    }
    return [...groups]
        .map(([key, rows]) => {
            const durations = rows
                .flatMap((row) => {
                    if (row.status === "unknown" || row.status === "running") return [];
                    const duration = row.finishedAt
                        ? Date.parse(row.finishedAt) - Date.parse(row.startedAt)
                        : NaN;
                    return Number.isFinite(duration) && duration >= 0 ? [duration] : [];
                })
                .sort((a, b) => a - b);
            return {
                key,
                kind: rows[0]!.kind,
                name: rows[0]!.name,
                calls: rows.length,
                failed: rows.filter((r) => r.status === "failed").length,
                unknown: rows.filter((r) => r.status === "unknown" || r.status === "running")
                    .length,
                interrupted: rows.filter((r) => r.status === "interrupted").length,
                durationSamples: durations.length,
                meanMs: durations.length
                    ? durations.reduce((a, b) => a + b, 0) / durations.length
                    : null,
                p50Ms: percentile(durations, 0.5),
                p95Ms: percentile(durations, 0.95),
                maxMs: durations.at(-1) ?? null,
                tokenReportedCalls: rows.filter((r) => r.usage !== undefined).length,
                totalTokens: rows.reduce((sum, r) => sum + (r.usage?.totalTokens ?? 0), 0),
            };
        })
        .sort((a, b) => b.calls - a.calls || a.key.localeCompare(b.key));
}
