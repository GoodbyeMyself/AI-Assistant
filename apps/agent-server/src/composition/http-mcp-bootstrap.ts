import type { CreateMcpLangChainToolsOptions } from "@assistant/mcp-client-runtime";
/** 从部署环境解析 Streamable HTTP MCP 列表，并校验演示模式与 delegation 密钥约束。 */

import { createHmac } from "node:crypto";
import { ServiceError } from "../shared/errors.js";
import { protectSensitiveOutput } from "@assistant/contracts";
import { z } from "zod";
import {
    connectApprovedHttpMcp,
    createApprovedMcpToolSnapshot,
    createMcpLangChainTools,
    discoverMcpTools,
    McpToolInvocationError,
    validateHttpMcpEndpoint,
    type McpToolApproval,
    parseMcpSkillApprovals,
    readApprovedMcpSkills,
    reviewMcpSkills,
    type VerifiedMcpSkill,
} from "@assistant/mcp-client-runtime";
import type { AuditDispatch, AuditDispatchReceipt } from "../modules/mcp/protection-audit.js";
import { requireMcpToolConfirmation } from "../modules/mcp/tool-confirmation.js";
import { collectMcpToolForm } from "../modules/mcp/tool-form.js";
import type { ConfiguredMcpRuntime } from "./mcp-bootstrap.js";

const serverSchema = z
    .object({
        serverId: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
        name: z.string().trim().min(1).max(100).optional(),
        enabled: z.boolean().default(true),
        endpoint: z.string().url(),
        allowedHosts: z.array(z.string().min(1)).min(1),
        localDemoHttp: z.boolean().default(false),
        authentication: z
            .enum(["local-delegation", "current-user", "bearer", "none"])
            .default("none"),
        bearerTokenEnv: z
            .string()
            .regex(/^[A-Z][A-Z0-9_]{0,99}$/)
            .optional(),
        discoveryTokenEnv: z
            .string()
            .regex(/^[A-Z][A-Z0-9_]{0,99}$/)
            .optional(),
        requireWriteProof: z.boolean().optional(),
        approvals: z.array(
            z
                .object({
                    toolName: z.string().min(1).max(128),
                    schemaDigest: z.string().regex(/^[a-f0-9]{64}$/),
                    riskLevel: z.enum(["read", "write", "destructive"]),
                })
                .strict(),
        ),
        skillApproval: z
            .object({
                catalogDigest: z.string().regex(/^[a-f0-9]{64}$/),
                skillNames: z
                    .array(
                        z
                            .string()
                            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
                            .max(64),
                    )
                    .min(1)
                    .max(32)
                    .refine(
                        (names) => new Set(names).size === names.length,
                        "Duplicate Skill names.",
                    )
                    .optional(),
            })
            .strict()
            .nullable()
            .optional(),
    })
    .strict();

/** 读取并校验 MCP_HTTP_SERVERS JSON 配置。 */
export function readHttpMcpDeploymentConfig(environment: NodeJS.ProcessEnv) {
    const raw = environment["MCP_HTTP_SERVERS"]?.trim();
    if (!raw) return undefined;
    const servers = z.array(serverSchema).parse(JSON.parse(raw));
    const localIssuer = servers.some(
        (server) => server.enabled && server.authentication === "local-delegation",
    );
    if (
        (localIssuer || servers.some((server) => server.localDemoHttp)) &&
        environment["ASSISTANT_LOCAL_DEMO"] !== "true"
    )
        throw new Error(
            "The bundled HTTP MCP credential issuer requires explicit ASSISTANT_LOCAL_DEMO=true.",
        );
    const secret = environment["MCP_DELEGATION_SECRET"] ?? "";
    if (localIssuer && secret.length < 64)
        throw new Error("MCP_DELEGATION_SECRET must contain at least 64 characters.");
    if (new Set(servers.map((server) => server.serverId)).size !== servers.length)
        throw new Error("Duplicate HTTP MCP Server id.");
    for (const server of servers) {
        validateHttpMcpEndpoint(server);
        if (server.enabled && server.authentication === "bearer" && !server.bearerTokenEnv)
            throw new Error("Bearer MCP requires an environment credential reference.");
    }
    return { servers, secret };
}

/** 为 local-delegation 或发现流程签发短期 HS256 JWT（audience 绑定 serverId）。 */
function tokenFor(
    secret: string,
    audience: string,
    subject: string,
    tenant: string,
    discovery: boolean,
): string {
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(
        JSON.stringify({
            iss: "assistant-local",
            aud: audience,
            sub: subject,
            tenant,
            iat: now,
            exp: now + 60,
            purpose: discovery ? "discovery" : "tool",
        }),
    ).toString("base64url");
    const signature = createHmac("sha256", secret)
        .update(`${header}.${payload}`)
        .digest("base64url");
    return `${header}.${payload}.${signature}`;
}

export type HttpMcpConfiguration = NonNullable<ReturnType<typeof readHttpMcpDeploymentConfig>> & {
    readManagementCredential?: (serverId: string) => Promise<string>;
    credentialRevision?: number;
    readCredential?: (
        serverId: string,
        identity?: { principalId: string; tenantId: string },
    ) => Promise<string>;
};
export type HttpMcpServer = HttpMcpConfiguration["servers"][number];

/** 管理通道独立取凭据，current-user 缺少配置时失败关闭。 */
function managementCredential(config: HttpMcpConfiguration, server: HttpMcpServer) {
    const environment = (name: string | undefined) => {
        const value = name ? process.env[name]?.trim() : undefined;
        if (!value || value.length > 16384 || /[\r\n]/.test(value))
            throw new ServiceError("MCP_MANAGEMENT_AUTH_REQUIRED", "管理发现凭据未配置。", 403);
        return Promise.resolve(value);
    };
    if (server.authentication === "none") return undefined;
    if (server.authentication === "current-user")
        return () =>
            config.readManagementCredential
                ? config.readManagementCredential(server.serverId)
                : environment(server.discoveryTokenEnv);
    if (server.discoveryTokenEnv) return () => environment(server.discoveryTokenEnv);
    if (server.authentication === "bearer")
        return () =>
            config.readCredential
                ? config.readCredential(server.serverId)
                : environment(server.bearerTokenEnv);
    return () =>
        Promise.resolve(
            tokenFor(config.secret, server.serverId, "platform-discovery", "platform", true),
        );
}

/** 仅做工具/Skill 发现：建立连接、执行 read 回调后立即关闭，不调用业务 Tool。 */
async function withDiscoveryConnection<T>(
    config: HttpMcpConfiguration,
    read: (client: Awaited<ReturnType<typeof connectApprovedHttpMcp>>["client"]) => Promise<T>,
) {
    const server = config.servers[0];
    if (!server || config.servers.length !== 1)
        throw new Error("One discovery target is required.");

    const token = managementCredential(config, server);
    // Resolve trusted credentials before transport setup so missing authorization
    // remains an actionable service error instead of a generic network failure.
    const resolvedToken = token ? await token() : undefined;
    const connection = await connectApprovedHttpMcp(
        server,
        resolvedToken === undefined ? undefined : () => Promise.resolve(resolvedToken),
    );
    try {
        return await read(connection.client);
    } finally {
        await connection.close();
    }
}

/** 对单一已配置连接执行 Tool 列表发现（管理员测试连接用）。 */
export async function discoverHttpMcpConnection(config: HttpMcpConfiguration) {
    return withDiscoveryConnection(config, async (client) => {
        const server = config.servers[0]!;
        const tools = await discoverMcpTools(client, {
            serverId: server.serverId,
            timeoutMs: 5000,
        });
        if (tools.length > 200) throw new Error("Too many MCP tools.");
        return tools;
    });
}

/** 发现 MCP 上发布的 Skills 并完成与已批准 Tool 快照的契约审查。 */
export async function discoverHttpMcpSkills(config: HttpMcpConfiguration) {
    return withDiscoveryConnection(config, async (client) => {
        const server = config.servers[0]!;
        const tools = await discoverMcpTools(client, {
            serverId: server.serverId,
            timeoutMs: 5000,
        });
        if (tools.length > 200) throw new Error("Too many MCP tools.");
        createApprovedMcpToolSnapshot(
            tools,
            server.approvals.map((approval) => ({ ...approval, serverId: server.serverId })),
        );
        return reviewMcpSkills({
            client,
            serverId: server.serverId,
            endpoint: server.endpoint,
            tools,
        });
    });
}

/** 单次远端调用结束后补记状态；网络失败不推断原业务结果。 */
async function withAuditDispatch<
    T extends { isError?: boolean | undefined; _meta?: Record<string, unknown> | undefined },
>(receipt: AuditDispatchReceipt | undefined, call: () => Promise<T>): Promise<T> {
    try {
        const result = await call();
        const error = result._meta?.["com.deep-agents.platform/public-error"];
        const uncertain =
            typeof error === "object" &&
            error !== null &&
            "code" in error &&
            error.code === "MCP_WRITE_OUTCOME_UNKNOWN";
        await receipt?.finish(uncertain ? "unknown" : result.isError ? "failed" : "completed");
        return result;
    } catch (error) {
        await receipt?.finish("unknown");
        throw error;
    }
}

/** 每次 Tool 调用独立建连；凭据按 principal 解析，不跨主体复用连接。 */
export async function connectApprovedHttpMcps(
    config: HttpMcpConfiguration,
    credentialFor?: (context: {
        principalId: string;
        tenantId: string;
        authorizationRef?: string | undefined;
        serverId: string;
        runId?: string | undefined;
    }) => Promise<string>,
    hooks: {
        assertCurrent?: () => void;
        onUnavailable?: () => void;
        auditDispatch?: (
            server: HttpMcpServer,
            input: AuditDispatch,
        ) => Promise<AuditDispatchReceipt | undefined>;
    } = {},
): Promise<ConfiguredMcpRuntime> {
    const tools: ConfiguredMcpRuntime["tools"][number][] = [];
    const serverStatuses: Record<string, unknown>[] = [];
    const toolStatuses: Record<string, unknown>[] = [];
    const skillReaders: ((
        principal: Parameters<NonNullable<ConfiguredMcpRuntime["loadSkills"]>>[0],
        runId?: string,
    ) => Promise<readonly VerifiedMcpSkill[]>)[] = [];
    const skillApprovals = config.servers.some((server) => server.skillApproval === undefined)
        ? parseMcpSkillApprovals(process.env["MCP_SKILL_APPROVALS"])
        : [];
    const evidenceReaders = new Map<string, NonNullable<ConfiguredMcpRuntime["resolveEvidence"]>>();
    const draftPreflights = new Map<
        string,
        NonNullable<ConfiguredMcpRuntime["preflightCsvDraft"]>
    >();
    for (const server of config.servers) {
        if (!server.enabled) continue;
        if (server.authentication === "current-user" && !credentialFor)
            throw new Error("Current-user MCP requires a trusted credential provider.");

        /** 从进程环境读取 MCP 凭据变量，拒绝空值、过长或含换行的值。 */
        const environmentToken = (name: string): Promise<string> => {
            const value = process.env[name]?.trim();
            if (!value || value.length > 16384 || /[\r\n]/.test(value))
                throw new Error("MCP credential is unavailable.");
            return Promise.resolve(value);
        };

        /** 按当前连接解析单次调用所需的 Bearer/delegation 凭据工厂。 */
        const credential = (identity: {
            principalId: string;
            tenantId: string;
            authorizationRef?: string | undefined;
            runId?: string | undefined;
        }) =>
            server.authentication === "none"
                ? undefined
                : server.authentication === "bearer"
                  ? () =>
                        config.readCredential
                            ? config.readCredential(server.serverId, identity)
                            : environmentToken(server.bearerTokenEnv!)
                  : server.authentication === "current-user"
                    ? () => credentialFor!({ ...identity, serverId: server.serverId })
                    : () =>
                          Promise.resolve(
                              tokenFor(
                                  config.secret,
                                  server.serverId,
                                  identity.principalId,
                                  identity.tenantId,
                                  false,
                              ),
                          );
        const approvals: McpToolApproval[] = server.approvals.map((approval) => ({
            ...approval,
            serverId: server.serverId,
        }));

        /** 发现远端 Tool 并与持久化 approvals 求交集，未批准 Tool 对运行时不可见。 */
        const validate = async (client: Parameters<typeof discoverMcpTools>[0]) => {
            const candidates = await discoverMcpTools(client, {
                serverId: server.serverId,
                timeoutMs: 5000,
            });
            const snapshot = createApprovedMcpToolSnapshot(candidates, approvals);
            // New, unapproved tools remain invisible; the approved subset must still match exactly.
            return snapshot;
        };
        const managementToken = managementCredential(config, server);
        const discovery = await connectApprovedHttpMcp(server, managementToken);
        /** 业务连接不列工具；每次执行前由管理通道核对批准契约。 */
        const validateMetadata = async () => {
            await withDiscoveryConnection({ ...config, servers: [server] }, validate);
            hooks.assertCurrent?.();
        };
        try {
            const snapshot = await validate(discovery.client);
            const skillApproval =
                server.skillApproval === undefined
                    ? skillApprovals.find((approval) => approval.serverId === server.serverId)
                    : server.skillApproval
                      ? {
                            serverId: server.serverId,
                            endpoint: server.endpoint,
                            catalogDigest: server.skillApproval.catalogDigest,
                            ...(server.skillApproval.skillNames === undefined
                                ? {}
                                : { skillNames: server.skillApproval.skillNames }),
                        }
                      : undefined;
            if (skillApproval) {
                if (
                    skillApproval.endpoint !== server.endpoint ||
                    !["current-user", "bearer"].includes(server.authentication)
                )
                    throw new Error(
                        "MCP Skills require the approved endpoint and current-user or bearer authentication.",
                    );
                skillReaders.push(async () => {
                    hooks.assertCurrent?.();
                    return withDiscoveryConnection(
                        { ...config, servers: [server] },
                        async (client) => {
                            const current = await validate(client);
                            return readApprovedMcpSkills({
                                client,
                                approval: skillApproval,
                                approvedTools: current.approved,
                                ...(hooks.assertCurrent
                                    ? { assertCurrent: hooks.assertCurrent }
                                    : {}),
                            });
                        },
                    );
                });
            }
            evidenceReaders.set(server.serverId, async (query, principal, context) => {
                hooks.assertCurrent?.();
                const approved = snapshot.approved.find(
                    (tool) =>
                        tool.name === query.toolName &&
                        tool.riskLevel === "read" &&
                        tool.schemaDigest === query.schemaDigest,
                );
                if (!approved) throw new Error("Evidence tool is no longer approved.");
                await validateMetadata();
                const connection = await connectApprovedHttpMcp(
                    server,
                    credential({
                        principalId: principal.id,
                        tenantId: principal.tenantId,
                        authorizationRef: principal.authorizationRef,
                    }),
                );
                try {
                    hooks.assertCurrent?.();
                    const dispatch = await hooks.auditDispatch?.(server, {
                        principalId: principal.id,
                        tenantId: principal.tenantId,
                        ...context,
                        toolName: approved.name,
                    });
                    hooks.assertCurrent?.();
                    const result = await withAuditDispatch(dispatch, () =>
                        connection.client.callTool(
                            {
                                name: approved.name,
                                arguments: query.arguments,
                                ...(dispatch
                                    ? {
                                          _meta: {
                                              "com.deep-agents.platform/call-ref": dispatch.callRef,
                                          },
                                      }
                                    : {}),
                            },
                            {
                                timeout: 15000,
                                signal: AbortSignal.timeout(15000),
                                toolDefinition: approved.definition,
                            },
                        ),
                    );
                    hooks.assertCurrent?.();
                    if (
                        result.isError ||
                        !result.structuredContent ||
                        typeof result.structuredContent !== "object" ||
                        Array.isArray(result.structuredContent) ||
                        JSON.stringify(result.structuredContent).length > 262144
                    )
                        throw new Error("Evidence query denied or unavailable.");
                    return protectSensitiveOutput(result.structuredContent) as Record<
                        string,
                        unknown
                    >;
                } finally {
                    await connection.close();
                }
            });
            // 草稿预检和 Agent 工具共用当前用户凭据、审批校验与派发审计。
            const invokeTool: NonNullable<CreateMcpLangChainToolsOptions["invokeTool"]> = async (
                request,
                options,
                context,
            ) => {
                hooks.assertCurrent?.();
                const identity = z
                    .object({
                        principalId: z.string().min(1),
                        tenantId: z.string().min(1),
                        runId: z.string().uuid(),
                        sessionId: z.string().uuid(),
                        authorizationRef: z.string().optional(),
                    })
                    .parse(context);
                options.signal?.throwIfAborted();
                await validateMetadata();
                const connection = await connectApprovedHttpMcp(server, credential(identity), {
                    personalCredential: server.authentication === "current-user",
                });
                try {
                    options.signal?.throwIfAborted();
                    hooks.assertCurrent?.();

                    /** 在 abort 与 assertCurrent 钩子之间执行单次 callTool。 */
                    const callCurrent = async (callRequest: typeof request) => {
                        options.signal?.throwIfAborted();
                        hooks.assertCurrent?.();
                        // 派发记录提交后才发送调用，保留已有写确认关联。
                        const dispatch = await hooks.auditDispatch?.(server, {
                            ...identity,
                            toolName: callRequest.name,
                        });
                        options.signal?.throwIfAborted();
                        hooks.assertCurrent?.();
                        const result = await withAuditDispatch(dispatch, () =>
                            connection.client.callTool(
                                dispatch
                                    ? {
                                          ...callRequest,
                                          _meta: {
                                              ...callRequest._meta,
                                              "com.deep-agents.platform/call-ref": dispatch.callRef,
                                          },
                                      }
                                    : callRequest,
                                options,
                            ),
                        );
                        hooks.assertCurrent?.();
                        return result;
                    };
                    const writeKey = request._meta?.["com.deep-agents.platform/write-key"];
                    const approvedTool = snapshot.approved.find(
                        (tool) => tool.name === request.name,
                    );
                    if (approvedTool?.riskLevel !== "read") {
                        if (typeof writeKey !== "string")
                            throw new Error("Writes require persisted user confirmation.");
                        return await callCurrent({
                            name: request.name,
                            arguments: request.arguments ?? {},
                            _meta: { "com.deep-agents.platform/write-key": writeKey },
                        });
                    }
                    return await callCurrent(request);
                } catch (error) {
                    if (
                        error instanceof McpToolInvocationError &&
                        error.code === "MCP_AUTH_REQUIRED"
                    )
                        throw error;
                    throw new Error(`MCP Tool request failed for '${server.serverId}'.`);
                } finally {
                    await connection.close();
                }
            };
            draftPreflights.set(server.serverId, async (attachments, principal, input, signal) => {
                const writeTool = snapshot.approved.find((tool) => tool.name === input.toolName);
                const draft = writeTool?.inputSchema["x-csv-draft"];
                const readTool =
                    draft && typeof draft === "object" && "preflightTool" in draft
                        ? snapshot.approved.find((tool) => tool.name === draft.preflightTool)
                        : undefined;
                if (!writeTool || !readTool) throw new Error("草稿工具未获当前审批。");
                if (input.version === undefined) {
                    return attachments.initializeCsvDraft(
                        input.sessionId,
                        input.attachmentId,
                        principal,
                        writeTool,
                    );
                }
                const callDraftTool = (name: string, args: Record<string, unknown>, key?: string) =>
                    invokeTool(
                        {
                            name,
                            arguments: args,
                            ...(key
                                ? { _meta: { "com.deep-agents.platform/write-key": key } }
                                : {}),
                        },
                        signal ? { signal } : {},
                        {
                            principalId: principal.id,
                            tenantId: principal.tenantId,
                            sessionId: input.sessionId,
                            runId: input.runId,
                            authorizationRef: input.authorizationRef,
                        },
                    );
                if (input.confirmationId) {
                    return attachments.submitCsvDraft(
                        input.sessionId,
                        input.attachmentId,
                        principal,
                        input.version,
                        input.confirmationId,
                        writeTool,
                        readTool,
                        async (args, key) => {
                            const result = await callDraftTool(writeTool.name, args, key);
                            return result.isError !== true && result.structuredContent != null;
                        },
                    );
                }
                return attachments.preflightCsvDraft(
                    input.sessionId,
                    input.attachmentId,
                    principal,
                    input.version,
                    writeTool,
                    readTool,
                    (args) => callDraftTool(readTool.name, args),
                );
            });
            tools.push(
                ...createMcpLangChainTools({
                    client: discovery.client,
                    approvedTools: snapshot.approved,
                    approveWrite: requireMcpToolConfirmation,
                    collectForm: collectMcpToolForm,
                    invokeTool,
                }),
            );
            serverStatuses.push({
                serverId: server.serverId,
                status: "ready",
                transport: "streamable-http",
                protocolEra: discovery.protocolEra,
                approvedToolCount: snapshot.approved.length,
                localDemo: server.localDemoHttp,
            });
            toolStatuses.push(
                ...snapshot.approved.map((tool) => ({
                    serverId: tool.serverId,
                    name: tool.name,
                    schemaDigest: tool.schemaDigest,
                    riskLevel: tool.riskLevel,
                    status: "approved",
                })),
            );
        } finally {
            await discovery.close();
        }
    }
    if (new Set(tools.map((tool) => tool.name)).size !== tools.length)
        throw new Error("MCP model Tool name conflict.");
    return {
        tools,
        serverStatuses,
        toolStatuses,
        close: () => Promise.resolve(),
        loadSkills: async (principal, runId) =>
            (await Promise.all(skillReaders.map((read) => read(principal, runId)))).flat(),
        preflightCsvDraft: (attachments, principal, input, signal) => {
            const preflight = draftPreflights.get(input.serverId);
            if (!preflight) throw new Error("草稿工具所在服务不可用。");
            return preflight(attachments, principal, input, signal);
        },
        resolveEvidence: async (query, principal, context) => {
            const read = evidenceReaders.get(query.serverId);
            if (!read) throw new Error("Evidence server is no longer approved.");
            return read(query, principal, context);
        },
    };
}
