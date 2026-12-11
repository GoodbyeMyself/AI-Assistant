/**
 * 会话附件策略与 DTO：上传扩展名/体积上限及解析状态，不含文件正文 schema。
 */
import { z } from "zod";

export const attachmentPolicySchema = z.object({
    maxFiles: z.number().int().min(1).max(20),
    maxFileSizeMB: z.number().positive().max(50),
    maxTotalSizeMB: z.number().positive().max(100),
    allowedExtensions: z
        .array(z.enum(["txt", "md", "csv", "pdf", "docx", "png", "jpg", "jpeg"]))
        .min(1),
});
export type AttachmentPolicy = z.infer<typeof attachmentPolicySchema>;

export const attachmentSummarySchema = z.object({
    id: z.string().uuid(),
    name: z.string().min(1).max(200),
    size: z.number().int().nonnegative(),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    parserVersion: z.enum(["documents-v1", "documents-ocr-v1"]),
});
export type AttachmentSummary = z.infer<typeof attachmentSummarySchema>;
export const attachmentDtoSchema = attachmentSummarySchema.extend({
    status: z.enum(["processing", "ready", "failed"]),
    createdAt: z.string(),
    error: z.string().optional(),
});
export type AttachmentDto = z.infer<typeof attachmentDtoSchema>;
export interface AttachmentSection {
    location: string;
    pageNumber?: number;
    method?: "text" | "ocr";
    confidence?: number;
    text: string;
}
