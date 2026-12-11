/** HTTP 入口及功能路由使用的服务依赖；不负责实例装配。 */
import type { VerifiedPrincipal } from "@assistant/context";
import type { ExpressionPreferencesService } from "../modules/preferences/service.js";
import type { ConfiguredMcpRuntime } from "../composition/mcp-bootstrap.js";
import type { RunFeedbackService } from "../modules/session/run-feedback.js";
import type { RunEvaluationService } from "../modules/session/run-evaluation.js";
import type { McpAccountBindings } from "../modules/mcp/accounts/service.js";
import type { PlatformAccountService } from "../modules/identity/accounts/service.js";
import type { HostHandoffService } from "../modules/identity/accounts/host-handoff.js";
import type { SecurityService } from "../modules/security/service.js";
import type { IntegrationClient } from "../modules/integrations/client.js";
import type { TraceOperationsService } from "../modules/traces/operations/service.js";
import type { TraceService } from "../modules/traces/service.js";

import type { EmbedTicketService } from "../modules/embed/embed-ticket.js";
import type { IdentityProvider } from "../modules/identity/identity.js";
import type { UsageService } from "../modules/usage/usage-service.js";
import type { AgentService } from "../modules/session/service.js";
import type { McpConnectionService } from "../modules/mcp/connection-service.js";

import type { FixedWindowRateLimiter } from "./http-support.js";

import type { MemoryService } from "../modules/memory/service.js";

export interface ApiHandlerOptions {
    memory?: MemoryService;
    integrations?: IntegrationClient;
    preferences?: ExpressionPreferencesService;
    csvDraftRuntime?: ConfiguredMcpRuntime["preflightCsvDraft"];
    traces?: TraceService;
    runFeedback?: RunFeedbackService;
    runEvaluation?: RunEvaluationService;
    startEvaluationExperiment?: (
        input: unknown,
        principal: VerifiedPrincipal,
    ) => Promise<{ id: string }>;
    traceOperations?: TraceOperationsService;
    usage?: UsageService;
    mcpManagement?: McpConnectionService;
    identity: IdentityProvider;
    accounts?: PlatformAccountService;
    hostHandoff?: HostHandoffService;
    mcpAccounts?: McpAccountBindings;
    service: AgentService;
    embedTickets?: EmbedTicketService;
    rateLimiter?: FixedWindowRateLimiter;
    security?: SecurityService;
}
