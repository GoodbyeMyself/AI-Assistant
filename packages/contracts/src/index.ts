/**
 * 包入口：只做 re-export，不在此文件新增 schema 或运行时逻辑。
 *
 * 分层说明见 packages/contracts/README.md。消费方应始终 `import … from "@assistant/contracts"`，
 * 不要依赖 dist 子路径或 src 相对路径，以免内部目录调整破坏引用。
 */
export { assistantViewSchema, type AssistantView } from "./ui/views.js";
export * from "./ui/charts.js";
export {
    hostActionParametersSchema,
    hostNavigationActionSchema,
    type HostNavigationAction,
} from "./ui/host-actions.js";
export * from "./governance/interrupts.js";
export { apiErrorSchema } from "./http/errors.js";
export {
    sessionPageQuerySchema,
    type SessionPageOptions,
    createRunRequestSchema,
    createSessionRequestSchema,
    patchSessionRequestSchema,
} from "./http/sessions-runs.js";
export {
    assistantEventSchema,
    assistantEventTypeSchema,
    type AssistantEvent,
    type AssistantEventType,
} from "./sse/assistant-events.js";
export * from "./ag-ui/index.js";
export { openApiDocument } from "./http/openapi.js";
export type {
    McpApprovalDto,
    McpAuthProfileDto,
    McpConnectionInput,
    McpConnectionDto,
    McpConfigurationDto,
    McpDiscoveryDto,
} from "./http/mcp-management.js";
export type { McpSkillReview, McpSkillDiscoveryDto } from "./http/mcp-management.js";

export type { ModelDto, ModelInput, ModelConfigurationDto } from "./http/model-management.js";

export type {
    TokenUsageTotals,
    TokenUsageGroup,
    TokenUsageCall,
    TokenUsageQuery,
    TokenUsageReport,
} from "./http/token-usage.js";
export * from "./ui/a2ui.js";
export * from "./privacy/sensitive-data.js";
export * from "./http/attachments.js";

export type {
    TracePayloadInfo,
    RunTraceSpan,
    RunTraceSummary,
    RunTracePage,
    RunTraceDetail,
    TraceGovernancePolicy,
    TraceCleanupPlan,
    TraceCleanupResult,
    TraceExportDocument,
} from "./http/run-traces.js";

export type {
    TraceMetricGroup,
    TraceMetrics,
    TraceAlert,
    TraceArchive,
    TraceKeyInventory,
    TraceOperationsPolicy,
    TraceRotationPlan,
} from "./http/trace-operations.js";

export * from "./http/security.js";
