/** Trace span payload 保留期、指纹与过期清理的纯函数规则。 */

import { createHash } from "node:crypto";
import { z } from "zod";
import type { TracePayloadInfo } from "@assistant/contracts";
import type { StoredTracePayload } from "../security/payload.js";
import type { StoredSpan } from "../persistence/repository.js";

export const retentionDaysSchema = z.number().int().min(1).max(3650);
export const DEFAULT_TRACE_RETENTION_DAYS = 30;

/** 从 RUN_TRACE_PAYLOAD_RETENTION_DAYS 读取天数，非法则启动失败。 */
export function readTraceRetentionDays(environment: NodeJS.ProcessEnv): number {
    const raw = environment["RUN_TRACE_PAYLOAD_RETENTION_DAYS"];
    if (raw === undefined) return DEFAULT_TRACE_RETENTION_DAYS;
    if (!/^\d{1,4}$/.test(raw)) throw new Error("Invalid RUN_TRACE_PAYLOAD_RETENTION_DAYS.");
    return retentionDaysSchema.parse(Number(raw));
}
export const TRACE_CLEANUP_BATCH = 100;
export const TRACE_EXPORT_MAX_SPANS = 2000;
export const TRACE_EXPORT_MAX_BYTES = 8 * 1024 * 1024;

/** Run 终态才允许 payload 保留期清理。 */
export const terminalTraceRun = (status: string): boolean =>
    ["completed", "failed", "cancelled"].includes(status);

/** 递归排序对象键，保证 span 指纹稳定。 */
function canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonical);
    if (value !== null && typeof value === "object")
        return Object.fromEntries(
            Object.entries(value)
                .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                .map(([key, item]) => [key, canonical(item)]),
        );
    return value;
}

/** span 全字段 canonical JSON 的 SHA-256，用于 cleanup/rotate 确认。 */
export const spanFingerprint = (span: StoredSpan): string =>
    createHash("sha256")
        .update(JSON.stringify(canonical(span)))
        .digest("hex");

/** 保留策略 cutoff：now 往前推 retentionDays 天的 ISO 时间。 */
export function traceCutoff(now: number, days: number): string {
    return new Date(now - days * 86400000).toISOString();
}

/** 终态 Run 且 span 已完成且 finishedAt 早于 cutoff 时视为 payload 可清理。 */
export function payloadExpired(span: StoredSpan, runStatus: string, cutoff: string): boolean {
    return (
        terminalTraceRun(runStatus) &&
        span.status !== "running" &&
        span.finishedAt !== undefined &&
        span.finishedAt < cutoff
    );
}

/** 判断是否包含Captured载荷。 */
export function hasCapturedPayload(span: StoredSpan): boolean {
    return span.input.state === "captured" || span.output?.state === "captured";
}

/** 将 captured payload 标记为 expired，丢弃密文仅保留元数据。 */
export function expirePayload(payload: StoredTracePayload, expiredAt: string): StoredTracePayload {
    if (payload.state !== "captured") return payload;
    return {
        state: "expired",
        policyVersion: payload.policyVersion,
        expiredAt,
        ...(payload.keyId === undefined ? {} : { keyId: payload.keyId }),
        ...(payload.bytes === undefined ? {} : { bytes: payload.bytes }),
        ...(payload.digest === undefined ? {} : { digest: payload.digest }),
    };
}

/** 对 span 两侧 payload 执行 expirePayload。 */
export function expiredSpan(span: StoredSpan, expiredAt: string): StoredSpan {
    return {
        ...span,
        input: expirePayload(span.input, expiredAt),
        ...(span.output ? { output: expirePayload(span.output, expiredAt) } : {}),
    };
}

/** API 展示的 TracePayloadInfo：过期后 state 投影为 expired。 */
export function retentionInfo(info: TracePayloadInfo, expired: boolean): TracePayloadInfo {
    return expired && info.state === "captured" ? { ...info, state: "expired" } : info;
}
