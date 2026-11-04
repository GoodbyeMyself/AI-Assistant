/** 运行追踪、归档与审计；本文件实现 retention.ts。 */

import { createHash } from "node:crypto";
import { z } from "zod";
import type { TracePayloadInfo } from "@assistant/contracts";
import type { StoredTracePayload } from "../security/payload.js";
import type { StoredSpan } from "../persistence/repository.js";

export const retentionDaysSchema = z.number().int().min(1).max(3650);
export const DEFAULT_TRACE_RETENTION_DAYS = 30;

/** 读取追踪保留策略Days。 */
export function readTraceRetentionDays(environment: NodeJS.ProcessEnv): number {
    const raw = environment["RUN_TRACE_PAYLOAD_RETENTION_DAYS"];
    if (raw === undefined) return DEFAULT_TRACE_RETENTION_DAYS;
    if (!/^\d{1,4}$/.test(raw)) throw new Error("Invalid RUN_TRACE_PAYLOAD_RETENTION_DAYS.");
    return retentionDaysSchema.parse(Number(raw));
}
export const TRACE_CLEANUP_BATCH = 100;
export const TRACE_EXPORT_MAX_SPANS = 2000;
export const TRACE_EXPORT_MAX_BYTES = 8 * 1024 * 1024;

/** 提供terminal追踪运行。 */
export const terminalTraceRun = (status: string): boolean =>
    ["completed", "failed", "cancelled"].includes(status);

/** 提供canonical。 */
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

/** 提供spanFingerprint。 */
export const spanFingerprint = (span: StoredSpan): string =>
    createHash("sha256")
        .update(JSON.stringify(canonical(span)))
        .digest("hex");

/** 提供追踪Cutoff。 */
export function traceCutoff(now: number, days: number): string {
    return new Date(now - days * 86400000).toISOString();
}

/** 提供载荷Expired。 */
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

/** 提供expire载荷。 */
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

/** 提供expiredSpan。 */
export function expiredSpan(span: StoredSpan, expiredAt: string): StoredSpan {
    return {
        ...span,
        input: expirePayload(span.input, expiredAt),
        ...(span.output ? { output: expirePayload(span.output, expiredAt) } : {}),
    };
}

/** 提供保留策略Info。 */
export function retentionInfo(info: TracePayloadInfo, expired: boolean): TracePayloadInfo {
    return expired && info.state === "captured" ? { ...info, state: "expired" } : info;
}
