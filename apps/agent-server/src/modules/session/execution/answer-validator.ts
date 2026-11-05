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

/** 清除误写到正文的工具调用块；未闭合的调用块丢弃至结尾，避免泄露参数。 */
function stripToolMarkup(text: string): string {
    const tags = /<\/?(tool_code|tool_call|function_call)(?=[\s/>])[^>]*>/gi;
    const stack: string[] = [];
    const parts: string[] = [];
    let cursor = 0;
    for (const match of text.matchAll(tags)) {
        const index = match.index;
        if (stack.length === 0) parts.push(text.slice(cursor, index));
        const tag = match[1]!.toLowerCase();
        if (match[0].startsWith("</")) {
            const opening = stack.lastIndexOf(tag);
            if (opening >= 0) stack.length = opening;
        } else if (!/\/\s*>$/.test(match[0])) {
            stack.push(tag);
        }
        cursor = index + match[0].length;
    }
    if (stack.length === 0) parts.push(text.slice(cursor));
    return parts
        .join("")
        .replace(/(^|\n)[ \t]*(`{3,}|~{3,})[\w-]*[ \t]*\r?\n\s*\2[ \t]*(?=\r?\n|$)/g, "$1")
        .trim();
}

/**
 * Validates only server-verifiable answer properties. It deliberately does not
 * ask another model to decide whether its own prose is authorized or factual.
 */
export function validateAnswer(
    input: AnswerValidationInput,
    policy: AgentRuntimePolicy["answerValidation"],
    validateEvidenceRef: (referenceId: string) => void,
): ValidatedAnswer {
    const draft = input.text.trim();
    if (draft.length > policy.maxAnswerCharacters)
        throw new AnswerValidationError("ANSWER_TOO_LARGE");
    const text = stripToolMarkup(draft);
    if (text.length === 0) throw new AnswerValidationError("ANSWER_EMPTY");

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
