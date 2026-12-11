/** 人工运行评测的管理端契约。 */
export type EvaluationStatus = "pending" | "ready" | "closed";
export type EvaluationVerdict = "pass" | "fail" | "unknown";

export interface EvaluationMaterial {
    issue: string;
    input: string;
    context: string;
    conditions: string[];
}

export interface EvaluationFinding {
    verdict: EvaluationVerdict;
    reason: string;
}

export interface EvaluationCase {
    id: string;
    sourceRunId: string;
    spanId: string | null;
    status: EvaluationStatus;
    revision: number;
    closeReason: string | null;
    createdAt: string;
}

export interface EvaluationDetail extends EvaluationCase {
    sourceAvailable: boolean;
    sourceRating: "up" | "down" | null;
    versions: { version: number; material: EvaluationMaterial }[] | null;
}

export interface EvaluationRecord {
    caseId: string;
    requestId: string;
    version: number;
    runId: string;
    actor: string;
    findings: EvaluationFinding[];
    /** 列表按评测使用的固定版本返回通过条件。 */
    conditions?: string[];
    verdict: EvaluationVerdict;
    createdAt: string;
}

export interface EvaluationPage<T> {
    items: T[];
    nextCursor: string | null;
}

export interface EvaluationSetMember {
    caseId: string;
    version: number;
}

export interface EvaluationExperiment {
    id: string;
    status: "queued" | "running" | "authorization_required" | "completed" | "failed" | "cancelled";
    modelCalls: number;
    modelVersion: string;
    entries: (EvaluationSetMember & {
        position: number;
        runId: string | null;
        status:
            | "queued"
            | "dispatching"
            | "running"
            | "completed"
            | "failed"
            | "cancelled"
            | "unknown";
    })[];
}

export interface EvaluationSet {
    id: string;
    name: string;
    revision: number;
    members: EvaluationSetMember[];
    publishedVersion: number;
    createdAt: string;
}

export interface EvaluationSetVersion {
    version: number;
    createdAt: string;
    members: EvaluationSetMember[];
}

export interface EvaluationSetDetail extends EvaluationSet {
    selected: EvaluationSetVersion | null;
    resolved: (EvaluationSetMember & { material: EvaluationMaterial | null })[];
}

export type EvaluationSetCommand =
    | { action: "create"; name: string; members?: EvaluationSetMember[] }
    | { action: "save"; id: string; revision: number; members: EvaluationSetMember[] }
    | { action: "publish"; id: string; revision: number };

export type EvaluationCommand =
    | { action: "create"; runId: string; spanId?: string }
    | { action: "publish"; caseId: string; revision: number; material: EvaluationMaterial }
    | { action: "close"; caseId: string; revision: number; reason: string }
    | {
          action: "record";
          caseId: string;
          version: number;
          runId: string;
          requestId: string;
          findings: EvaluationFinding[];
      };
