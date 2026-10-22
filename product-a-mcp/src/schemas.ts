import { z } from "zod";

export const PRODUCT_A_QUALITY_TREND_TOOL_NAME = "get_quality_trend";
export const PLATFORM_GOVERNANCE_META_KEY = "com.deep-agents.platform/governance";

const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000;

export const productAQualityTrendInputSchema = z
  .object({
    tableId: z.string().trim().min(1).max(200),
    startTime: z.iso.datetime({ offset: true }),
    endTime: z.iso.datetime({ offset: true }),
  })
  .strict()
  .superRefine((input, context) => {
    const start = Date.parse(input.startTime);
    const end = Date.parse(input.endTime);
    if (end < start) {
      context.addIssue({
        code: "custom",
        path: ["endTime"],
        message: "endTime precedes startTime.",
      });
      return;
    }
    if (end - start > MAX_RANGE_MS) {
      context.addIssue({
        code: "custom",
        path: ["endTime"],
        message: "The Product A quality trend range cannot exceed 31 days.",
      });
    }
  });

const evidenceSchema = z
  .object({
    id: z.string().min(1),
    source: z
      .object({
        type: z.enum(["table", "dataset", "metric", "record", "task", "document", "service"]),
        id: z.string().min(1),
        title: z.string().optional(),
      })
      .strict(),
    collectedAt: z.iso.datetime({ offset: true }),
    dataScope: z
      .object({
        from: z.string().optional(),
        to: z.string().optional(),
      })
      .strict()
      .optional(),
    methodology: z.string().min(1).optional(),
    referenceId: z.string().min(1),
  })
  .strict();

const productAQualityTrendDataSchema = z
  .object({
    tableId: z.string().min(1),
    metric: z.literal("quality_score"),
    unit: z.literal("percent"),
    aggregation: z.literal("daily"),
    timezone: z.string().min(1),
    points: z.array(
      z
        .object({
          time: z.iso.date(),
          value: z.number().min(0).max(100),
        })
        .strict(),
    ),
    missingDates: z.array(z.iso.date()).optional(),
  })
  .strict();

export const productAQualityTrendResultSchema = z
  .object({
    status: z.enum(["success", "partial", "error"]),
    data: productAQualityTrendDataSchema.nullable(),
    evidence: z.array(evidenceSchema),
    dataScope: z
      .object({
        start: z.string().optional(),
        end: z.string().optional(),
        timezone: z.string().optional(),
      })
      .strict()
      .optional(),
    warnings: z.array(
      z
        .object({
          code: z.string().min(1),
          message: z.string().min(1),
        })
        .strict(),
    ),
    error: z
      .object({
        code: z.enum([
          "FORBIDDEN",
          "INVALID_INPUT",
          "INSUFFICIENT_DATA",
          "UPSTREAM_TIMEOUT",
          "UPSTREAM_ERROR",
        ]),
        message: z.string().min(1),
        retryable: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((result, context) => {
    if (result.status === "error" && (result.data !== null || result.error === undefined)) {
      context.addIssue({ code: "custom", message: "Error results require null data and error." });
    }
    if (result.status !== "error" && (result.data === null || result.error !== undefined)) {
      context.addIssue({
        code: "custom",
        message: "Successful or partial results require data and no error.",
      });
    }
  });

export const productAGovernanceMetadata = Object.freeze({
  protocolVersion: "1",
  riskLevel: "read",
});

export type ProductAQualityTrendInput = z.infer<typeof productAQualityTrendInputSchema>;
export type ProductAQualityTrendResult = z.infer<typeof productAQualityTrendResultSchema>;
