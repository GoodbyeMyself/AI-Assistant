import { z } from "zod";

export const PRODUCT_B_OPEN_WORK_ORDERS_TOOL_NAME = "list_open_work_orders";
export const PLATFORM_GOVERNANCE_META_KEY = "com.deep-agents.platform/governance";

const workOrderPrioritySchema = z.enum(["critical", "high", "normal"]);

export const productBOpenWorkOrdersInputSchema = z
  .object({
    siteCode: z.string().trim().min(1).max(80),
    priorities: z.array(workOrderPrioritySchema).min(1).max(3).optional(),
    limit: z.number().int().min(1).max(20).default(10),
  })
  .strict();

const productBWorkOrderSchema = z
  .object({
    workOrderId: z.string().min(1),
    title: z.string().min(1),
    priority: workOrderPrioritySchema,
    scheduledDate: z.iso.date(),
    assignedTeam: z.string().min(1),
  })
  .strict();

const productBEvidenceSchema = z
  .object({
    id: z.string().min(1),
    source: z
      .object({
        type: z.literal("service"),
        id: z.string().min(1),
      })
      .strict(),
    collectedAt: z.iso.datetime({ offset: true }),
    referenceId: z.string().min(1),
  })
  .strict();

const productBOpenWorkOrdersDataSchema = z
  .object({
    siteCode: z.string().min(1),
    total: z.number().int().nonnegative(),
    workOrders: z.array(productBWorkOrderSchema),
  })
  .strict();

export const productBOpenWorkOrdersResultSchema = z
  .object({
    status: z.enum(["success", "error"]),
    data: productBOpenWorkOrdersDataSchema.nullable(),
    evidence: z.array(productBEvidenceSchema),
    error: z
      .object({
        code: z.enum(["FORBIDDEN", "UPSTREAM_TIMEOUT", "UPSTREAM_ERROR"]),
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
    if (result.status === "success" && (result.data === null || result.error !== undefined)) {
      context.addIssue({ code: "custom", message: "Successful results require data and no error." });
    }
  });

export const productBGovernanceMetadata = Object.freeze({
  protocolVersion: "1",
  riskLevel: "read",
});

export type ProductBOpenWorkOrdersInput = z.infer<typeof productBOpenWorkOrdersInputSchema>;
export type ProductBOpenWorkOrdersResult = z.infer<typeof productBOpenWorkOrdersResultSchema>;
