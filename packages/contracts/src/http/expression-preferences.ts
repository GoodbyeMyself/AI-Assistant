/** 本人表达偏好契约，仅接受固定的语言、长度与展示枚举。 */
import { z } from "zod";

export const expressionPreferencesSchema = z
    .object({
        language: z.enum(["auto", "zh-CN", "en"]),
        length: z.enum(["auto", "concise", "detailed"]),
        presentation: z.enum(["auto", "paragraphs", "list"]),
    })
    .strict();

export type ExpressionPreferences = z.infer<typeof expressionPreferencesSchema>;

/** 完整替换须由本人明确确认，缺省字段不能隐式覆盖已有设置。 */
export const saveExpressionPreferencesSchema = z
    .object({
        confirmed: z.literal(true),
        preferences: expressionPreferencesSchema,
    })
    .strict();
