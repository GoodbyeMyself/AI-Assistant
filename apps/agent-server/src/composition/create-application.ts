/** 组装 agent-server 依赖图：身份、MCP 运行时、Session/Run、模型、追踪与 HTTP API。 */
import type { IntegrationClient } from "../modules/integrations/client.js";

import { RunFeedbackService } from "../modules/session/run-feedback.js";
import { RunEvaluationService } from "../modules/session/run-evaluation.js";
import { ProtectionAudit } from "../modules/mcp/protection-audit.js";
import { connectApprovedHttpMcps } from "./http-mcp-bootstrap.js";
import { HttpProfileIdentityProvider } from "../modules/identity/http-profile-identity.js";
import { HostHandoffService } from "../modules/identity/accounts/host-handoff.js";
import { createHash } from "node:crypto";
import { McpAccountBindings } from "../modules/mcp/accounts/service.js";
import { McpCredentialCipher } from "../modules/mcp/accounts/crypto.js";
import {
    PlatformAccountService,
    withPlatformAccounts,
    isPlatformAccount,
} from "../modules/identity/accounts/service.js";
import type { PlatformAccountsConfig } from "../modules/identity/accounts/config.js";
import { SecurityService } from "../modules/security/service.js";
import { SecurityRepository } from "../modules/security/repository.js";
import {
    countContextTokens,
    resolveAgentRuntimePolicy,
    resolveAutoCompactTokenLimit,
    type AgentRuntimePolicy,
} from "@assistant/agent-runtime";
import type { UsageBudgetGuard } from "../modules/usage/usage-collector.js";
import type { VerifiedPrincipal } from "@assistant/context";
import { createRunSkillSnapshot, runSkillPermissions } from "./mcp-skill-snapshot.js";
import type { VerifiedMcpSkill } from "@assistant/mcp-client-runtime";
import { TraceOperationsRepository } from "../modules/traces/operations/repository.js";
import { TraceOperationsService } from "../modules/traces/operations/service.js";
import { TraceArchiveStore } from "../modules/traces/archive/archive-store.js";
import {
    readOperationsConfig,
    type TraceOperationsConfig,
} from "../modules/traces/operations/config.js";
import type { TraceKeyring } from "../modules/traces/security/payload.js";
import { TraceRepository } from "../modules/traces/persistence/repository.js";
import { TracePayloadCodec } from "../modules/traces/security/payload.js";
import { TraceService } from "../modules/traces/service.js";
import { UsageService } from "../modules/usage/usage-service.js";
import {
    ExpressionPreferencesService,
    expressionPreferencesContext,
} from "../modules/preferences/service.js";
import { AttachmentService } from "../modules/attachments/service.js";
import { AttachmentRepository } from "../modules/attachments/repository.js";
import type { AttachmentConfiguration } from "../modules/attachments/config.js";
import {
    MemoryUsageRepository,
    PostgresUsageRepository,
} from "../modules/usage/usage-repository.js";
import { ChatOpenAI } from "@langchain/openai";
import { ModelService } from "../modules/model/model-service.js";
import { ModelProviderRegistry } from "../modules/model/provider-registry.js";
import { ScopedModelService } from "../modules/model/scoped-model-service.js";
import {
    MemoryModelRepository,
    PostgresModelRepository,
} from "../modules/model/model-repository.js";
import type { AgentRuntimePolicyInput } from "@assistant/agent-runtime";
import type { BaseLanguageModel } from "@langchain/core/language_models/base";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { MemorySaver } from "@langchain/langgraph";
import type { FilesystemPermission } from "deepagents";

import { createApiHandler } from "../http/api.js";
import { ContextService, PlatformContextAuthorizer } from "../modules/context/context-service.js";
import { EmbedTicketService } from "../modules/embed/embed-ticket.js";
import {
    UnauthenticatedIdentityProvider,
    type EmbedIdentityProvider,
} from "../modules/identity/identity.js";
import { AgentRunner, type StreamingAgent } from "../modules/session/execution/runner.js";
import { AgentService } from "../modules/session/service.js";
import { InMemoryAgentStore } from "../modules/session/persistence/store.js";
import { createAgentPlatformRuntime } from "./runtime-bootstrap.js";
import { EvaluationWorker } from "../modules/session/evaluation-worker.js";
import { createPostgresStorage } from "./postgres-storage.js";
import type { AgentStore } from "../modules/session/persistence/agent-store.js";
import type { ConfiguredMcpRuntime } from "./mcp-bootstrap.js";
import { ServiceError } from "../shared/errors.js";
import { DynamicMcpRuntime } from "./dynamic-mcp-runtime.js";
import { McpConnectionService } from "../modules/mcp/connection-service.js";
import {
    MemoryMcpConnectionRepository,
    PostgresMcpConnectionRepository,
} from "../modules/mcp/connection-repository.js";

import { MemoryService } from "../modules/memory/service.js";
import { configuredMemoryEmbedding } from "../modules/memory/embedding.js";
import { MemoryWorker } from "../modules/memory/worker.js";

/** 按部署选项组装 agent-server 依赖并返回 HTTP handler。 */
export async function createAgentApplication(options: {
    traceEncryptionKey?: string | TraceKeyring;
    traceOperations?: TraceOperationsConfig;
    traceRetentionDays?: number;
    attachments?: AttachmentConfiguration;
    model?: BaseLanguageModel;
    managedModels?: { environment: NodeJS.ProcessEnv };
    memoryEnvironment?: NodeJS.ProcessEnv;
    tools?: readonly StructuredToolInterface[];
    workspaceRoot?: string;
    skills?: string[];
    permissions?: readonly FilesystemPermission[];
    mcpServers?: readonly Record<string, unknown>[];
    mcpTools?: readonly Record<string, unknown>[];
    platformExtensions?: readonly Record<string, unknown>[];
    integrations?: IntegrationClient;
    modelConfig?: {
        readonly id: string;
        readonly provider: string;
        readonly model: string;
        readonly version: string;
    };
    runtimePolicy?: AgentRuntimePolicyInput;
    databaseUrl?: string;
    identity?: EmbedIdentityProvider;
    platformAccounts?: PlatformAccountsConfig;
    resolveMcpEvidence?: ConfiguredMcpRuntime["resolveEvidence"];
    managedMcp?: {
        environment: NodeJS.ProcessEnv;
        credentialFor?: Parameters<typeof connectApprovedHttpMcps>[1];
    };
    dynamicMcp?: ConfiguredMcpRuntime & {
        snapshot(
            serverIds?: readonly string[],
            principal?: VerifiedPrincipal,
        ): Promise<{
            tools: readonly StructuredToolInterface[];
            version: string;
            release?: () => void;
            loadSkills?: (
                principal: VerifiedPrincipal,
                runId?: string,
            ) => Promise<readonly VerifiedMcpSkill[]>;
        }>;
    };
}) {
    const modelConfig = options.modelConfig ?? {
        id: "default",
        provider: "test",
        model: "configured-model",
        version: "1",
    };
    const storage =
        options.databaseUrl === undefined
            ? undefined
            : await createPostgresStorage(
                  options.databaseUrl,
                  `${modelConfig.id}@${modelConfig.version}`,
              );
    const store: AgentStore =
        storage?.store ?? new InMemoryAgentStore(`${modelConfig.id}@${modelConfig.version}`);
    const checkpointer = storage?.checkpointer ?? new MemorySaver();
    let memoryWorker: MemoryWorker | undefined;
    let audit: ProtectionAudit | undefined;
    let managedRuntime: DynamicMcpRuntime | undefined;
    let mcpAccounts: McpAccountBindings | undefined;
    let traceOperations: TraceOperationsService | undefined;
    const attachments = options.attachments
        ? new AttachmentService(
              options.attachments,
              new AttachmentRepository(storage?.store.pool),
              store,
          )
        : undefined;
    try {
        await attachments?.initialize();
        const preferences = storage
            ? new ExpressionPreferencesService(storage.store.pool)
            : undefined;
        await preferences?.initialize();
        const memory = storage
            ? new MemoryService(
                  storage.store.pool,
                  configuredMemoryEmbedding(options.memoryEnvironment ?? {}),
              )
            : undefined;
        await memory?.initialize();
        const traceRepository = new TraceRepository(storage?.store.pool);
        await traceRepository.initialize();
        const traceCodec = new TracePayloadCodec(options.traceEncryptionKey);
        const traces = new TraceService(
            traceRepository,
            traceCodec,
            store,
            options.traceRetentionDays,
        );
        const operationsConfig = options.traceOperations ?? readOperationsConfig({});
        const operationsRepository = new TraceOperationsRepository(
            traceRepository,
            storage?.store.pool,
        );
        await operationsRepository.initialize();
        const archiveStore = new TraceArchiveStore(operationsConfig.archiveRoot);
        await archiveStore.initialize();
        const operations = new TraceOperationsService(
            operationsRepository,
            traceRepository,
            traces,
            archiveStore,
            traceCodec,
            operationsConfig,
            store,
        );
        traceOperations = operations;
        traceRepository.failureObserver = (tenant) => operations.persistenceFailure(tenant);
        const usage = new UsageService(
            storage ? new PostgresUsageRepository(storage.store.pool) : new MemoryUsageRepository(),
        );
        await usage.initialize();
        const security = new SecurityService(new SecurityRepository(storage?.store.pool));
        await security.initialize();
        const runPolicies = new Map<string, AgentRuntimePolicy>();

        /** 按 Run 绑定的 modelConfigVersion 解析 AgentRuntimePolicy（含 per-run 覆盖）。 */
        const policyFor = (id: string) =>
            runPolicies.get(id) ?? resolveAgentRuntimePolicy(options.runtimePolicy);

        /** 单 Run 内模型调用次数与输出 Token 硬上限（与 Security 策略联动）。 */
        const budgetFor = (principal: VerifiedPrincipal, maxCalls: number): UsageBudgetGuard => {
            let calls = 0;
            const started = new Set<string>();
            return {
                before: async (id, payload, extra) => {
                    if (started.has(id)) return;
                    if (++calls > maxCalls)
                        throw new ServiceError(
                            "MODEL_CALL_LIMITED",
                            "本轮模型调用已达安全上限。",
                            429,
                        );
                    const invocation = extra?.["invocation_params"] as
                        | Record<string, unknown>
                        | undefined;
                    const output =
                        invocation?.["max_completion_tokens"] ?? invocation?.["max_tokens"];
                    if (typeof output !== "number")
                        throw new ServiceError(
                            "MODEL_OUTPUT_LIMITED",
                            "模型未提供明确输出上限，已阻止调用。",
                            409,
                        );
                    await security.reserve(
                        id,
                        principal,
                        Buffer.byteLength(JSON.stringify({ payload, invocation })),
                        output,
                    );
                    started.add(id);
                },
                after: (id, total) => security.settle(id, total),
            };
        };
        const providers = options.managedModels
            ? new ModelProviderRegistry(options.managedModels.environment, storage?.store.pool)
            : undefined;
        await providers?.initialize();
        const models = options.managedModels
            ? new ScopedModelService(
                  new ModelService(
                      storage
                          ? new PostgresModelRepository(storage.store.pool)
                          : new MemoryModelRepository(),
                      options.managedModels.environment,
                      undefined,
                      undefined,
                      providers,
                  ),
                  options.managedModels.environment,
                  storage?.store.pool,
              )
            : undefined;
        await models?.initialize();
        if (models) {
            models.outputTokenLimit = () => security.currentPolicy.maxOutputTokens;
            models.acquireTest = async (principal) => (await security.acquire(principal)).release;
            models.isInUse = (id) => store.hasUnfinishedModelRuns(id);
            models.usageForTest = (model, principal) =>
                usage.collector(
                    {
                        tenantId: principal.tenantId,
                        userId: principal.id,
                        userName: principal.displayName,
                        source: "connection-test",
                        modelId: model.id,
                        modelVersion: model.id + "@" + model.version,
                        modelName: model.name,
                        provider: model.provider,
                        model: model.model,
                    },
                    model.id.startsWith("u:") ? undefined : budgetFor(principal, 1),
                );
        }
        if (!models && !options.model)
            throw new Error("A model or managed model registry is required.");
        // Bootstrap only: actual managed runs must resolve an enabled persisted model before execution.
        const bootstrapModel =
            options.model ??
            new ChatOpenAI({ apiKey: "configuration-required", model: "configuration-required" });
        let mcpManagement: McpConnectionService | undefined;
        if (options.managedMcp) {
            mcpManagement = new McpConnectionService(
                storage
                    ? new PostgresMcpConnectionRepository(
                          storage.store.pool,
                          options.managedModels?.environment["MODEL_ENCRYPTION_KEY"] ??
                              options.managedMcp.environment["MODEL_ENCRYPTION_KEY"] ??
                              "",
                      )
                    : new MemoryMcpConnectionRepository(),
                options.managedMcp.environment,
            );
            await mcpManagement.initialize();
            const management = mcpManagement;
            if (storage) {
                audit = new ProtectionAudit(
                    storage.store.pool,
                    () => management.accountTargets(),
                    options.managedMcp.environment,
                    async (serverId, fingerprint) => {
                        const target = management
                            .accountTargets()
                            .find((item) => item.server.serverId === serverId);
                        if (!target?.server.enabled || target.fingerprint !== fingerprint)
                            throw new Error("MCP audit target changed.");
                        return management.runtimeConfiguration().readManagementCredential!(
                            serverId,
                        );
                    },
                );
                await audit.initialize();
                management.audit = audit;
            }
            managedRuntime = new DynamicMcpRuntime(
                () => management.runtimeConfiguration(),
                options.platformAccounts
                    ? async (context) => {
                          if (context.authorizationRef?.startsWith("platform-account:")) {
                              if (!mcpAccounts)
                                  throw new ServiceError(
                                      "MCP_AUTH_REQUIRED",
                                      "尚未绑定业务账号。",
                                      403,
                                  );
                              return mcpAccounts.credentialFor(context);
                          }
                          // 直接宿主身份也只允许部署明确关联的目标，不能将 A Token 转发给 B。
                          const profile =
                              legacyIdentity instanceof HttpProfileIdentityProvider
                                  ? legacyIdentity.config
                                  : undefined;
                          const issuerRef = profile
                              ? createHash("sha256")
                                    .update(
                                        JSON.stringify([
                                            profile.endpoint,
                                            profile.allowedOrigin,
                                            profile.tenantId,
                                            profile.idPath,
                                        ]),
                                    )
                                    .digest("hex")
                              : undefined;
                          if (
                              !issuerRef ||
                              !options.platformAccounts?.hostGrantTargets.some(
                                  (mapping) =>
                                      mapping.issuerRef === issuerRef &&
                                      mapping.serverId === context.serverId,
                              )
                          )
                              throw new ServiceError(
                                  "MCP_AUTH_REQUIRED",
                                  "该宿主来源未关联此 MCP。",
                                  403,
                              );
                          if (!options.managedMcp?.credentialFor)
                              throw new ServiceError("MCP_AUTH_REQUIRED", "业务身份不可用。", 403);
                          return options.managedMcp.credentialFor(context);
                      }
                    : options.managedMcp.credentialFor,
                (config, credentials, hooks) =>
                    connectApprovedHttpMcps(config, credentials, {
                        ...hooks,
                        ...(audit ? { auditDispatch: audit.dispatch.bind(audit) } : {}),
                    }),
            );
            management.statusProvider = (principal) => managedRuntime!.serverStatusesFor(principal);
        }
        const dynamicMcp = managedRuntime ?? options.dynamicMcp;
        const boot = createAgentPlatformRuntime({
            model: bootstrapModel,
            checkpointer,
            ...(options.tools === undefined ? {} : { tools: options.tools }),
            ...(options.workspaceRoot === undefined
                ? {}
                : { workspaceRoot: options.workspaceRoot }),
            ...(options.skills === undefined ? {} : { skills: options.skills }),
            ...(options.permissions === undefined ? {} : { permissions: options.permissions }),
            ...(options.runtimePolicy === undefined
                ? {}
                : { runtimePolicy: options.runtimePolicy }),
        });
        const runner = new AgentRunner(
            boot.agent as unknown as StreamingAgent,
            store,
            boot.runtimePolicy,
            async (run, principal) => {
                const experimentId = run.evaluationExperimentId;
                const reserve = experimentId
                    ? async () => {
                          if (
                              !(await runEvaluation?.experiments.reserveModelCall(
                                  experimentId,
                                  principal,
                              ))
                          )
                              throw new ServiceError(
                                  "EVALUATION_BUDGET_EXHAUSTED",
                                  "实验已超时或调用额度已用完。",
                                  409,
                              );
                      }
                    : undefined;
                if (run.readOnlyEvaluation && (!reserve || !models))
                    throw new ServiceError("EVALUATION_UNAVAILABLE", "实验模型预算不可用。", 503);
                const model =
                    models?.modelForVersion(run.modelConfigVersion, principal, reserve) ??
                    bootstrapModel;
                const grants =
                    isPlatformAccount(principal) && mcpAccounts
                        ? await mcpAccounts.forRun(principal, run.id)
                        : undefined;
                // 平台账号无业务授权时工具为空，但仍建立管理通道连接以加载静态 Skills。
                const snapshot: {
                    tools: readonly StructuredToolInterface[];
                    version: string;
                    release?: () => void;
                    loadSkills?: (
                        principal: VerifiedPrincipal,
                        runId?: string,
                    ) => Promise<readonly VerifiedMcpSkill[]>;
                } = dynamicMcp
                    ? await dynamicMcp.snapshot(
                          isPlatformAccount(principal) && mcpAccounts
                              ? (grants?.serverIds ?? [])
                              : undefined,
                          principal,
                      )
                    : { tools: [], version: "none" };
                let skillSnapshot: Awaited<ReturnType<typeof createRunSkillSnapshot>> | undefined;
                // 快照工具会在整个 Run 内使用。初始化失败与执行结束都必须释放。
                const dispose = async () => {
                    try {
                        await skillSnapshot?.close();
                    } finally {
                        snapshot.release?.();
                    }
                };
                try {
                    if (grants) snapshot.version += ":" + grants.version;
                    const integrations = run.readOnlyEvaluation
                        ? undefined
                        : await options.integrations?.tools();
                    if (integrations?.version)
                        snapshot.version += ":integrations:" + integrations.version;
                    if (run.resumedFromRunId) {
                        const previous = await store.requireRun(run.resumedFromRunId, principal);
                        if (previous.mcpConfigVersion !== snapshot.version)
                            throw new ServiceError(
                                "MCP_CONFIGURATION_CHANGED",
                                "MCP 配置或可用工具已变化，请重新发起操作并确认。",
                                409,
                            );
                    }
                    await store.setRunMcpConfigVersion(run.id, snapshot.version);
                    const tools = run.readOnlyEvaluation
                        ? [...snapshot.tools]
                        : [
                              ...(options.tools ?? []),
                              ...snapshot.tools,
                              ...(integrations?.tools ?? []),
                          ];
                    if (new Set(tools.map((tool) => tool.name)).size !== tools.length)
                        throw new Error("Configured Tool names conflict.");
                    const mcpSkills = run.readOnlyEvaluation
                        ? []
                        : ((await snapshot.loadSkills?.(principal, run.id)) ?? []);
                    skillSnapshot = mcpSkills.length
                        ? await createRunSkillSnapshot({
                              mcpSkills,
                              ...(options.workspaceRoot
                                  ? { workspaceRoot: options.workspaceRoot }
                                  : {}),
                              ...(options.skills ? { skills: options.skills } : {}),
                          })
                        : undefined;
                    const policy = policyFor(run.id);
                    const modelLimit = models?.describeVersion(
                        run.modelConfigVersion,
                        principal,
                    ).autoCompactTokenLimit;
                    const memoryContext =
                        memory &&
                        !run.readOnlyEvaluation &&
                        !run.resumedFromRunId &&
                        run.message.trim() !== "/compact"
                            ? await memory.recall(principal, run.message).catch(() => "")
                            : "";
                    const runtime = createAgentPlatformRuntime({
                        ...options,
                        model,
                        tools,
                        checkpointer,
                        ...(memoryContext ? { memoryContext } : {}),
                        runtimePolicy: {
                            ...policy,
                            contextCompression: {
                                ...policy.contextCompression,
                                ...(modelLimit === undefined
                                    ? {}
                                    : { modelAutoCompactTokenLimit: modelLimit }),
                            },
                        },
                        ...(run.readOnlyEvaluation ? { readOnlyEvaluation: true } : {}),
                        ...(skillSnapshot
                            ? {
                                  workspaceRoot: skillSnapshot.workspaceRoot,
                                  skills: skillSnapshot.skills,
                                  permissions: runSkillPermissions,
                              }
                            : {}),
                    });
                    const agent = runtime.agent as unknown as StreamingAgent;
                    return {
                        stream: (input, config) => agent.stream(input, config),
                        contextSummary: (config) =>
                            runtime.contextSummary(
                                config as Parameters<typeof runtime.contextSummary>[0],
                            ),
                        maintainContext: (config) =>
                            runtime.maintainContext(
                                config as Parameters<typeof runtime.maintainContext>[0],
                            ),
                        ...(agent.getState
                            ? { getState: (config: unknown) => agent.getState!(config) }
                            : {}),
                        dispose,
                    };
                } catch (error) {
                    await dispose();
                    throw error;
                }
            },
            (run, principal) => {
                const model = models?.describeVersion(run.modelConfigVersion, principal);
                return usage.collector(
                    {
                        tenantId: principal.tenantId,
                        userId: principal.id,
                        userName: principal.displayName,
                        sessionId: run.sessionId,
                        runId: run.id,
                        source: "conversation",
                        modelId: model?.id ?? modelConfig.id,
                        modelVersion: run.modelConfigVersion,
                        modelName: model?.name ?? modelConfig.model,
                        provider: model?.provider ?? modelConfig.provider,
                        model: model?.model ?? modelConfig.model,
                    },
                    model?.scope === "personal"
                        ? undefined
                        : budgetFor(principal, policyFor(run.id).limits.maxModelCallsPerRun),
                );
            },
        );
        runner.memory = memory;
        if (memory)
            memoryWorker = new MemoryWorker(memory, async (job, prompt, signal) => {
                if (accounts && !(await accounts.memoryOwnerActive(job.tenant_id, job.owner_id)))
                    return;
                const principal: VerifiedPrincipal = {
                    id: job.owner_id,
                    tenantId: job.tenant_id,
                    displayName: job.owner_id,
                    permissionScopes: [],
                    authorizedObjectIds: [],
                    authorizationRef: "memory-worker",
                };
                if (job.version.startsWith("u:")) await models?.personalFor(principal);
                const model = models?.modelForVersion(job.version, principal) ?? bootstrapModel;
                const info = models?.describeVersion(job.version, principal);
                const collector = usage.collector(
                    {
                        tenantId: principal.tenantId,
                        userId: principal.id,
                        userName: principal.displayName,
                        sessionId: job.session_id,
                        runId: job.run_id,
                        source: "memory",
                        modelId: info?.id ?? modelConfig.id,
                        modelVersion: job.version,
                        modelName: info?.name ?? modelConfig.model,
                        provider: info?.provider ?? modelConfig.provider,
                        model: info?.model ?? modelConfig.model,
                    },
                    info?.scope === "personal" ? undefined : budgetFor(principal, 1),
                );
                const output: unknown = await model.invoke(prompt, {
                    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
                    callbacks: [collector],
                });
                if (output && typeof output === "object" && "content" in output)
                    return output.content;
            });
        runner.policyForRun = (run) => policyFor(run.id);
        runner.traceForRun = async (run) => {
            try {
                return await traces.begin(run);
            } catch (error) {
                await operations.persistenceFailure(run.tenantId);
                throw error;
            }
        };
        runner.preferencesContextProvider = preferences
            ? async (principal) => expressionPreferencesContext(await preferences.read(principal))
            : undefined;
        runner.attachmentContextProvider = attachments
            ? (run, principal, report) =>
                  attachments.context(run.sessionId, run.attachments ?? [], principal, report)
            : undefined;
        const service = new AgentService(
            store,
            new ContextService(new PlatformContextAuthorizer()),
            runner,
            {
                models: [{ ...modelConfig, enabled: true }],

                /** 动态 MCP 连接状态或静态配置，供 Shell 展示 Server 列表。 */
                get mcpServers() {
                    return dynamicMcp?.serverStatuses ?? options.mcpServers ?? [];
                },

                /** 运行时 Tool 批准状态，供 Shell 展示 MCP 能力清单。 */
                get mcpTools() {
                    return dynamicMcp?.toolStatuses ?? options.mcpTools ?? [];
                },
                platformExtensions: options.platformExtensions ?? [],
            },
            async (query, principal, context) => {
                const resolve = managedRuntime?.resolveEvidence ?? options.resolveMcpEvidence;
                if (!resolve)
                    throw new ServiceError(
                        "EVIDENCE_UNAVAILABLE",
                        "MCP evidence source unavailable.",
                        403,
                    );
                return resolve(query, principal, context);
            },
            models,
            attachments,
        );
        service.contextUsage = async (sessionId, principal) => {
            const session = await store.requireSession(sessionId, principal);
            await models?.prepare(principal);
            const version = models?.version(session.modelId, principal);
            const model =
                version === undefined
                    ? bootstrapModel
                    : (models?.modelForVersion(version, principal) ?? bootstrapModel);
            const modelLimit =
                version === undefined
                    ? undefined
                    : models?.describeVersion(version, principal).autoCompactTokenLimit;
            const base = resolveAgentRuntimePolicy(options.runtimePolicy);
            const policy = resolveAgentRuntimePolicy({
                ...base,
                contextCompression: {
                    ...base.contextCompression,
                    ...(modelLimit === undefined ? {} : { modelAutoCompactTokenLimit: modelLimit }),
                },
            });
            const messages = await boot.contextMessages({
                configurable: { thread_id: session.threadId },
            });
            return {
                estimatedTokens: countContextTokens(messages),
                autoCompactTokenLimit: resolveAutoCompactTokenLimit(model, policy),
            };
        };
        service.admission = async (principal, modelVersion) => {
            // 从已校验归属的模型版本解析范围，个人模型只使用平台频率和并发准入。
            const model =
                modelVersion !== undefined
                    ? models?.describeVersion(modelVersion, principal)
                    : undefined;
            const releaseProvider = model && providers?.acquire(model.provider);
            const isPersonal = model?.scope === "personal";
            const lease = await security
                .acquire(principal, isPersonal ? "personal" : "platform")
                .catch((error: unknown) => {
                    releaseProvider?.();
                    throw error;
                });
            /** 运行结束或启动失败时同时释放安全准入和供应商。 */
            const release = () => {
                releaseProvider?.();
                lease.release();
            };
            if (isPersonal) return { started: () => undefined, release };

            let runId: string | undefined;
            return {
                started: (id) => {
                    runId = id;
                    const base = resolveAgentRuntimePolicy(options.runtimePolicy);
                    runPolicies.set(
                        id,
                        resolveAgentRuntimePolicy({
                            ...base,
                            limits: {
                                ...base.limits,
                                maxModelCallsPerRun: Math.min(
                                    base.limits.maxModelCallsPerRun,
                                    lease.policy.maxModelCallsPerRun,
                                ),
                                maxToolCallsPerRun: Math.min(
                                    base.limits.maxToolCallsPerRun,
                                    lease.policy.maxToolCallsPerRun,
                                ),
                                runTimeoutMs: Math.min(
                                    base.limits.runTimeoutMs,
                                    lease.policy.runTimeoutMs,
                                ),
                            },
                        }),
                    );
                },
                release: () => {
                    if (runId) runPolicies.delete(runId);
                    release();
                },
            };
        };
        const legacyIdentity: EmbedIdentityProvider =
            options.identity ?? new UnauthenticatedIdentityProvider();
        let accounts: PlatformAccountService | undefined;
        if (options.platformAccounts) {
            if (!storage) throw new Error("Platform accounts require PostgreSQL persistence.");
            accounts = new PlatformAccountService(storage.store.pool, options.platformAccounts);
            await accounts.setup();
        }
        if (accounts && options.platformAccounts && mcpManagement && storage) {
            const management = mcpManagement;
            mcpAccounts = new McpAccountBindings(
                storage.store.pool,
                new McpCredentialCipher(
                    options.managedModels?.environment["MODEL_ENCRYPTION_KEY"] ??
                        options.managedMcp?.environment["MODEL_ENCRYPTION_KEY"] ??
                        "",
                ),
                () => management.accountTargets(),
                options.platformAccounts,
            );
            await mcpAccounts.setup();
            const bindings = mcpAccounts;
            accounts.revokeMcpBindings = (client, userId) =>
                bindings.revokeForAccount(client, userId);
        }
        const identity = accounts ? withPlatformAccounts(legacyIdentity, accounts) : legacyIdentity;
        let hostHandoff: HostHandoffService | undefined;
        if (accounts && storage && legacyIdentity instanceof HttpProfileIdentityProvider) {
            const profile = legacyIdentity.config;
            const issuer = createHash("sha256")
                .update(
                    JSON.stringify([
                        profile.endpoint,
                        profile.allowedOrigin,
                        profile.tenantId,
                        profile.idPath,
                    ]),
                )
                .digest("hex");
            hostHandoff = new HostHandoffService(
                storage.store.pool,
                accounts,
                legacyIdentity,
                issuer,
                new URL(profile.endpoint).host,
            );
            if (mcpAccounts) {
                const bindings = mcpAccounts;
                const hostIdentity = legacyIdentity;
                // 宿主接续按部署计算的 issuer 摘要匹配，只有显式声明该来源的目标才会被替换。
                hostHandoff.prepareMcpGrants = (principal) =>
                    bindings.prepareHostGrants(
                        principal,
                        () =>
                            hostIdentity.credentialFor({
                                principalId: principal.id,
                                tenantId: principal.tenantId,
                                authorizationRef: principal.authorizationRef,
                            }),
                        issuer,
                    );
                hostHandoff.revokeHostMcpGrants = (client, accountId) =>
                    bindings.revokeHostGrants(client, accountId);
            }
            await hostHandoff.setup();
        }
        const embedTickets = new EmbedTicketService(identity);
        const runFeedback = storage ? new RunFeedbackService(storage.store.pool) : undefined;
        const runEvaluation = storage
            ? new RunEvaluationService(storage.store.pool, traces.detail.bind(traces))
            : undefined;
        await runEvaluation?.experiments.recover();
        const evaluationAuthorization = mcpAccounts?.owner.bind(mcpAccounts);
        const evaluationWorker =
            runEvaluation && models && mcpAccounts
                ? new EvaluationWorker(
                      runEvaluation.experiments,
                      service,
                      mcpAccounts.owner.bind(mcpAccounts),
                  )
                : undefined;
        const purgeFeedback = () => {
            void runFeedback?.purgeExpired().catch(() => {
                console.error("Failed to purge expired run feedback.");
            });
        };
        purgeFeedback();
        const feedbackTimer = runFeedback ? setInterval(purgeFeedback, 60 * 60 * 1000) : undefined;
        feedbackTimer?.unref();
        const purgeEvaluation = () => {
            void runEvaluation?.purgeExpired().catch(() => {
                console.error("Failed to purge expired run evaluations.");
            });
        };
        purgeEvaluation();
        const evaluationTimer = runEvaluation
            ? setInterval(purgeEvaluation, 60 * 60 * 1000)
            : undefined;
        evaluationTimer?.unref();
        const handler = createApiHandler({
            ...(options.integrations ? { integrations: options.integrations } : {}),
            ...(managedRuntime ? { csvDraftRuntime: managedRuntime.preflightCsvDraft } : {}),
            ...(runFeedback ? { runFeedback } : {}),
            ...(runEvaluation ? { runEvaluation } : {}),
            ...(evaluationWorker && runEvaluation && models && evaluationAuthorization
                ? {
                      startEvaluationExperiment: async (input, principal) => {
                          if (!principal.permissionScopes.includes("platform:admin"))
                              throw new ServiceError(
                                  "FORBIDDEN",
                                  "仅平台管理员可以执行离线评测。",
                                  403,
                              );
                          await evaluationAuthorization(principal);
                          await models.prepare(principal);
                          const version = models.version(undefined, principal);
                          const experiment = await runEvaluation.experiments.create(
                              input,
                              version,
                              principal,
                          );
                          evaluationWorker.start(experiment, principal);
                          return { id: experiment.id };
                      },
                  }
                : {}),
            ...(preferences ? { preferences } : {}),
            ...(memory ? { memory } : {}),
            identity,
            ...(accounts ? { accounts } : {}),
            ...(hostHandoff ? { hostHandoff } : {}),
            ...(mcpAccounts ? { mcpAccounts } : {}),
            service,
            embedTickets,
            usage,
            traces,
            traceOperations: operations,
            security,
            ...(mcpManagement ? { mcpManagement } : {}),
        });
        operations.start();
        memoryWorker?.start();
        return Promise.resolve({
            ...boot,
            checkpointer,
            dispose: async () => {
                clearInterval(feedbackTimer);
                clearInterval(evaluationTimer);
                await evaluationWorker?.close();
                await runner.close();
                await memoryWorker?.close();
                await operations.close();
                await attachments?.close();
                await managedRuntime?.close();
                await audit?.close();
                await storage?.close();
            },
            embedTickets,
            handler,
            identity,
            runner,
            traces,
            traceOperations: operations,
            mcpManagement,
            security,
            usage,
            models,
            service,
            store,
        });
    } catch (error) {
        await memoryWorker?.close();
        await traceOperations?.close();
        await attachments?.close();
        await managedRuntime?.close();
        await audit?.close();
        await storage?.close();
        throw error;
    }
}
