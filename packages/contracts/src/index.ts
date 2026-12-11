/**
 * 包入口：只做 re-export，不在此文件新增 schema 或运行时逻辑。
 *
 * 分层与导出清单见 packages/contracts/README.md。消费方应始终
 * `import … from "@assistant/contracts"`，不要依赖 dist 子路径或 src 相对路径，
 * 以免内部目录调整破坏引用。
 *
 * 下方按 UI → 治理 → HTTP/SSE → AG-UI → 管理面 DTO → 隐私/附件 → Trace 分组，
 * 仅作阅读索引，不改变导出符号集合。
 */

// UI：受控 ViewModel、图表 Tool、宿主导航动作。
export { assistantViewSchema, type AssistantView } from "./ui/views.js";
export * from "./ui/charts.js";
export {
    hostActionParametersSchema,
    hostNavigationActionSchema,
    type HostNavigationAction,
} from "./ui/host-actions.js";

// 治理：Run interrupt 公开面与 resume 请求校验。
export * from "./governance/interrupts.js";

// HTTP 写请求与统一错误体。
export { apiErrorSchema } from "./http/errors.js";
export {
    sessionPageQuerySchema,
    type SessionPageOptions,
    createRunRequestSchema,
    createSessionRequestSchema,
    patchSessionRequestSchema,
} from "./http/sessions-runs.js";

// SSE：Run 事件持久化/重放信封（data 按 type 在 producer/consumer 侧细化校验）。
export {
    assistantEventSchema,
    assistantEventTypeSchema,
    type AssistantEvent,
    type AssistantEventType,
} from "./sse/assistant-events.js";

// AG-UI 1.0：官方 schema 校验、企业 metadata、AssistantEvent 确定性投影。
export * from "./ag-ui/index.js";

// API 路径索引（契约测试与文档生成用，非完整 OpenAPI operation 定义）。
export { openApiDocument } from "./http/openapi.js";

// MCP 管理面响应/输入 DTO（无 Zod，与 agent-server 映射同步）。
export type {
    McpApprovalDto,
    McpAuthProfileDto,
    McpConnectionInput,
    McpConnectionDto,
    McpConfigurationDto,
    McpDiscoveryDto,
    McpSkillReview,
    McpSkillDiscoveryDto,
} from "./http/mcp-management.js";

export type {
    ContextUsageDto,
    ModelDto,
    ModelInput,
    ModelConfigurationDto,
    ModelProviderDto,
    ModelProviderCredentialDto,
    ModelProviderCredentialInput,
    ModelProviderRecommendationDto,
    ModelProvidersDto,
    ModelProviderChange,
} from "./http/model-management.js";

export type {
    TokenUsageTotals,
    TokenUsageGroup,
    TokenUsageCall,
    TokenUsageQuery,
    TokenUsageReport,
} from "./http/token-usage.js";

// A2UI v0.9 表单 schema、Surface 快照与 resume 动作。
export * from "./ui/a2ui.js";

// 平台通用敏感数据保护（不替代 MCP response.protection）。
export * from "./privacy/sensitive-data.js";

export * from "./http/attachments.js";

// Run Trace 治理：摘要、Span、保留清理与导出 DTO。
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
export type * from "./http/run-evaluation.js";

// Trace 运维：指标、告警、归档与密钥轮换 DTO。
export type {
    TraceMetricGroup,
    TraceMetrics,
    TraceAlert,
    TraceArchive,
    TraceKeyInventory,
    TraceOperationsPolicy,
    TraceRotationPlan,
} from "./http/trace-operations.js";

// 平台运行保护策略 schema 与当日预算状态 DTO。
export * from "./http/security.js";

export * from "./http/expression-preferences.js";
export * from "./http/memory.js";
export type {
    IntegrationCatalog,
    IntegrationChange,
    IntegrationToolActionChange,
    IntegrationKind,
    IntegrationPackage,
} from "./http/integrations.js";
