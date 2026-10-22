import { McpServer } from "@modelcontextprotocol/server";

import {
  PLATFORM_GOVERNANCE_META_KEY,
  PRODUCT_A_QUALITY_TREND_TOOL_NAME,
  productAGovernanceMetadata,
  productAQualityTrendInputSchema,
  productAQualityTrendResultSchema,
  type ProductAQualityTrendInput,
  type ProductAQualityTrendResult,
} from "./schemas.js";

function listMissingDates(startTime: string, endTime: string): string[] {
  const current = new Date(`${startTime.slice(0, 10)}T00:00:00Z`);
  const end = new Date(`${endTime.slice(0, 10)}T00:00:00Z`);
  const dates: string[] = [];
  while (current < end) {
    dates.push(current.toISOString().slice(0, 10));
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return dates;
}

function queryProductAQuality(input: ProductAQualityTrendInput): ProductAQualityTrendResult {
  if (input.tableId !== "orders") {
    return {
      status: "error",
      data: null,
      evidence: [],
      warnings: [],
      error: {
        code: "FORBIDDEN",
        message: "Product A denied this business object.",
        retryable: false,
      },
    };
  }

  const missingDates = listMissingDates(input.startTime, input.endTime);
  const partial = missingDates.length > 0;
  return {
    status: partial ? "partial" : "success",
    data: {
      tableId: input.tableId,
      metric: "quality_score",
      unit: "percent",
      aggregation: "daily",
      timezone: "Asia/Shanghai",
      points: [{ time: input.endTime.slice(0, 10), value: 96 }],
      ...(partial ? { missingDates } : {}),
    },
    evidence: [
      {
        id: "product-a-quality-evidence",
        source: { type: "table", id: input.tableId },
        collectedAt: "2026-10-21T00:00:00+08:00",
        dataScope: { from: input.startTime, to: input.endTime },
        methodology: "Product A daily quality score mapped without filling missing dates.",
        referenceId: `product-a:mcp:quality:${input.tableId}`,
      },
    ],
    dataScope: {
      start: input.startTime,
      end: input.endTime,
      timezone: "Asia/Shanghai",
    },
    warnings: partial
      ? [{ code: "MISSING_DATES", message: "Product A returned only the latest daily point." }]
      : [],
  };
}

export interface ProductAMcpServerOptions {
  readonly beforeQuery?: (input: ProductAQualityTrendInput, signal: AbortSignal) => Promise<void>;
}

export function createProductAMcpServer(options: ProductAMcpServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: "product-a-mcp", version: "0.1.0" },
    { maxToolInputElements: 32 },
  );

  server.registerTool(
    PRODUCT_A_QUALITY_TREND_TOOL_NAME,
    {
      title: "Get Product A quality trend",
      description: "Return an authorized Product A daily quality-score trend.",
      inputSchema: productAQualityTrendInputSchema,
      outputSchema: productAQualityTrendResultSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        [PLATFORM_GOVERNANCE_META_KEY]: productAGovernanceMetadata,
      },
    },
    async (input, context) => {
      await options.beforeQuery?.(input, context.mcpReq.signal);
      const result = queryProductAQuality(input);
      return {
        content: [
          {
            type: "text",
            text:
              result.status === "error"
                ? "Product A denied this quality query."
                : `Product A returned ${result.data?.points.length ?? 0} quality point(s).`,
          },
        ],
        structuredContent: result,
      };
    },
  );

  return server;
}
