/**
 * Run 中断与恢复相关 schema。
 *
 * - `enterpriseApprovalInterruptValueSchema`：Graph/interrupt 写入时的完整审批载荷。
 * - `assistantInterruptSchema`：写入 SSE / AG-UI 对外可见字段（不含 Tool 原始参数）。
 * - `resumeRunRequestSchema`：客户端 resume 端点，带幂等 clientRequestId。
 */
import { z } from "zod";
import { a2uiFormActionSchema, a2uiFormSchema, validateFormValues } from "../ui/a2ui.js";

/** `POST /api/v1/runs/{id}/resume`；恢复一个由服务端登记的 AG-UI interrupt。 */
export const resumeRunRequestSchema = z.discriminatedUnion("status", [
    z
        .object({
            interruptId: z.string().trim().min(1).max(200),
            status: z.literal("resolved"),
            payload: z.union([
                z.object({ approved: z.literal(true) }).strict(),
                z.object({ form: a2uiFormActionSchema }).strict(),
            ]),
            clientRequestId: z.string().trim().min(1).max(200),
        })
        .strict(),
    z
        .object({
            interruptId: z.string().trim().min(1).max(200),
            status: z.literal("cancelled"),
            payload: z
                .object({ approved: z.literal(false) })
                .strict()
                .optional(),
            clientRequestId: z.string().trim().min(1).max(200),
        })
        .strict(),
]);

/** 业务 Tool/Graph 通过 LangGraph interrupt 提交的受控审批说明。 */
export const enterpriseApprovalInterruptValueSchema = z
    .object({
        type: z.literal("approval"),
        reason: z.string().trim().min(1).max(100),
        message: z.string().trim().min(1).max(6_000),
        toolCallId: z.string().trim().min(1).max(200).optional(),
        responseSchema: z.record(z.string(), z.unknown()).optional(),
        expiresAt: z.iso.datetime({ offset: true }).optional(),
    })
    .strict();

export const enterpriseInputInterruptValueSchema = z
    .object({
        type: z.literal("input"),
        reason: z.literal("a2ui_form"),
        message: z.string().min(1).max(6000),
        toolCallId: z.string().min(1).max(200),
        form: a2uiFormSchema,
        expiresAt: z.iso.datetime({ offset: true }),
    })
    .strict();
export const enterpriseInterruptValueSchema = z.union([
    enterpriseApprovalInterruptValueSchema,
    enterpriseInputInterruptValueSchema,
]);

/** 持久事件中公开的中断内容；不包含原始 Tool 参数或可信执行上下文。 */
export const assistantInterruptSchema = z
    .object({
        id: z.string().min(1).max(200),
        reason: z.string().min(1).max(100),
        message: z.string().min(1).max(6_000).optional(),
        toolCallId: z.string().min(1).max(200).optional(),
        responseSchema: z.record(z.string(), z.unknown()).optional(),
        expiresAt: z.iso.datetime({ offset: true }).optional(),
        form: a2uiFormSchema.optional(),
    })
    .strict();

export const runInterruptedDataSchema = z
    .object({ interrupts: z.array(assistantInterruptSchema).min(1) })
    .strict();

export type AssistantInterrupt = z.infer<typeof assistantInterruptSchema>;
export type ResumeRunRequest = z.infer<typeof resumeRunRequestSchema>;

/** 在消费 interrupt 或发起 resumed Run 前，校验 resume 载荷与挂起 interrupt 类型一致。 */
export function validateInterruptResponse(
    interrupt: AssistantInterrupt,
    response: ResumeRunRequest,
): void {
    if (response.status === "cancelled") return;

    if (interrupt.form === undefined) {
        if (!("approved" in response.payload)) throw new Error("An approval response is required.");
        return;
    }

    // A2UI 表单 interrupt 必须回传匹配的 submit 动作与字段值。
    if (!("form" in response.payload)) throw new Error("A form response is required.");
    const event = response.payload.form.action;
    if (
        event.surfaceId !== interrupt.form.surfaceId ||
        event.name !== "submit" ||
        event.sourceComponentId !== "submit"
    )
        throw new Error("The form action does not match the pending surface.");
    validateFormValues(interrupt.form.schema, event.context.values);
}
