/** 会话运行、历史恢复与持久化；本文件实现 answer-validator.ts。 */

import type { AgentRuntimePolicy } from "@assistant/agent-runtime";

export type AnswerValidationErrorCode =
    | "ANSWER_EMPTY"
    | "ANSWER_TOO_LARGE"
    | "EVIDENCE_REQUIRED"
    | "EVIDENCE_INVALID";

export class AnswerValidationError extends Error {
    /** 初始化实例依赖与状态。 */
    constructor(readonly code: AnswerValidationErrorCode) {
        super("The generated answer did not satisfy the trusted answer contract.");
        this.name = "AnswerValidationError";
    }
}

export interface AnswerValidationInput {
    readonly text: string;
    readonly evidenceRefs: readonly string[];
    readonly capabilityStatuses: readonly ("success" | "partial" | "error")[];
}

export interface ValidatedAnswer {
    readonly text: string;
    readonly evidenceRefs: readonly string[];
    readonly partial: boolean;
}

const PARTIAL_DISCLOSURE =
    "> Data limitation / 数据限制：至少一个业务能力返回了部分结果，请结合证据、范围和警告解读。";

/**
 * Validates only server-verifiable answer properties. It deliberately does not
 * ask another model to decide whether its own prose is authorized or factual.
 */
export function validateAnswer(
    input: AnswerValidationInput,
    policy: AgentRuntimePolicy["answerValidation"],
    validateEvidenceRef: (referenceId: string) => void,
): ValidatedAnswer {
    const text = input.text.trim();
    if (text.length === 0) throw new AnswerValidationError("ANSWER_EMPTY");
    if (text.length > policy.maxAnswerCharacters)
        throw new AnswerValidationError("ANSWER_TOO_LARGE");

    const evidenceRefs = [...new Set(input.evidenceRefs)];
    // A model-written marker never creates provenance or grants access. Historical
    // and fabricated references are removed from the released answer.
    const citedText = text.replace(
        /\[\[evidence:([^\]\r\n]*)\]\]/g,
        (marker: string, referenceId: string) => (evidenceRefs.includes(referenceId) ? marker : ""),
    );
    if (citedText.trim().length === 0) throw new AnswerValidationError("ANSWER_EMPTY");
    try {
        for (const referenceId of evidenceRefs) validateEvidenceRef(referenceId);
    } catch {
        throw new AnswerValidationError("EVIDENCE_INVALID");
    }

    const hasBusinessResult = input.capabilityStatuses.some(
        (status) => status === "success" || status === "partial",
    );
    if (policy.requireEvidenceForBusinessResults && hasBusinessResult && evidenceRefs.length === 0)
        throw new AnswerValidationError("EVIDENCE_REQUIRED");

    const partial = input.capabilityStatuses.includes("partial");
    const releasedText =
        partial && policy.appendPartialDisclosure
            ? `${citedText}\n\n${PARTIAL_DISCLOSURE}`
            : citedText;
    if (releasedText.length > policy.maxAnswerCharacters)
        throw new AnswerValidationError("ANSWER_TOO_LARGE");

    return { text: releasedText, evidenceRefs, partial };
}
