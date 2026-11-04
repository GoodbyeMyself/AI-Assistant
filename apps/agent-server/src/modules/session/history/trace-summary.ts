/** 会话运行、历史恢复与持久化；本文件实现 trace-summary.ts。 */

import { protectSensitiveOutput, type RunTraceSummary } from "@assistant/contracts";
import type { RunRecord, SessionRecord } from "../persistence/store.js";

type TraceRunFields = Pick<
    RunRecord,
    | "id"
    | "sessionId"
    | "ownerId"
    | "status"
    | "modelConfigVersion"
    | "contextSnapshotId"
    | "mcpConfigVersion"
    | "createdAt"
    | "resumedFromRunId"
>;

/** Explicit audit metadata projection; never include messages, attachments or checkpoints. */
export function traceSummary(
    run: TraceRunFields,
    title: string,
    sessionStatus: SessionRecord["status"],
): RunTraceSummary {
    let sessionTitle = "会话名称不可显示";
    try {
        const value = protectSensitiveOutput(title);
        if (typeof value === "string") sessionTitle = value;
    } catch {
        /* A blocked title must not expose secrets through audit metadata. */
    }
    return {
        id: run.id,
        sessionId: run.sessionId,
        ownerId: run.ownerId,
        status: run.status,
        modelConfigVersion: run.modelConfigVersion,
        contextSnapshotId: run.contextSnapshotId,
        createdAt: run.createdAt,
        sessionTitle,
        sessionStatus,
        ...(run.mcpConfigVersion ? { mcpConfigVersion: run.mcpConfigVersion } : {}),
        ...(run.resumedFromRunId ? { resumedFromRunId: run.resumedFromRunId } : {}),
    };
}
