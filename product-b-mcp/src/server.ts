import { McpServer } from "@modelcontextprotocol/server";

import {
  PLATFORM_GOVERNANCE_META_KEY,
  PRODUCT_B_OPEN_WORK_ORDERS_TOOL_NAME,
  productBGovernanceMetadata,
  productBOpenWorkOrdersInputSchema,
  productBOpenWorkOrdersResultSchema,
  type ProductBOpenWorkOrdersInput,
  type ProductBOpenWorkOrdersResult,
} from "./schemas.js";

const productBWorkOrders = Object.freeze([
  {
    workOrderId: "wo-2048",
    title: "Inspect cooling pump vibration",
    priority: "critical" as const,
    scheduledDate: "2026-10-23",
    assignedTeam: "Reliability East",
  },
  {
    workOrderId: "wo-2051",
    title: "Replace loading-bay safety sensor",
    priority: "high" as const,
    scheduledDate: "2026-10-24",
    assignedTeam: "Facilities East",
  },
  {
    workOrderId: "wo-2060",
    title: "Quarterly generator inspection",
    priority: "normal" as const,
    scheduledDate: "2026-10-28",
    assignedTeam: "Power Systems",
  },
]);

function queryProductBWorkOrders(
  input: ProductBOpenWorkOrdersInput,
): ProductBOpenWorkOrdersResult {
  if (input.siteCode !== "east-plant") {
    return {
      status: "error",
      data: null,
      evidence: [],
      error: {
        code: "FORBIDDEN",
        message: "Product B denied access to this site.",
        retryable: false,
      },
    };
  }

  const priorityFilter = input.priorities === undefined ? undefined : new Set(input.priorities);
  const authorizedOrders = productBWorkOrders
    .filter((workOrder) => priorityFilter?.has(workOrder.priority) ?? true)
    .slice(0, input.limit);

  return {
    status: "success",
    data: {
      siteCode: input.siteCode,
      total: authorizedOrders.length,
      workOrders: authorizedOrders,
    },
    evidence: [
      {
        id: "product-b-work-orders-evidence",
        source: { type: "service", id: "product-b-maintenance" },
        collectedAt: "2026-10-22T09:00:00+08:00",
        referenceId: `product-b:mcp:work-orders:${input.siteCode}`,
      },
    ],
  };
}

export interface ProductBMcpServerOptions {
  readonly beforeQuery?: (
    input: ProductBOpenWorkOrdersInput,
    signal: AbortSignal,
  ) => Promise<void>;
}

export function createProductBMcpServer(options: ProductBMcpServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: "product-b-mcp", version: "0.1.0" },
    { maxToolInputElements: 32 },
  );

  server.registerTool(
    PRODUCT_B_OPEN_WORK_ORDERS_TOOL_NAME,
    {
      title: "List Product B open work orders",
      description: "Return authorized open maintenance work orders for one Product B site.",
      inputSchema: productBOpenWorkOrdersInputSchema,
      outputSchema: productBOpenWorkOrdersResultSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        [PLATFORM_GOVERNANCE_META_KEY]: productBGovernanceMetadata,
      },
    },
    async (input, context) => {
      await options.beforeQuery?.(input, context.mcpReq.signal);
      const result = queryProductBWorkOrders(input);
      return {
        content: [
          {
            type: "text",
            text:
              result.status === "error"
                ? "Product B denied this work-order query."
                : `Product B returned ${result.data?.total ?? 0} open work order(s).`,
          },
        ],
        structuredContent: result,
      };
    },
  );

  return server;
}
