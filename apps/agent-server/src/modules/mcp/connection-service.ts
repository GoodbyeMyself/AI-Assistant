/** MCP 连接注册表：管理员 CRUD、发现/批准 Tool 与 Skill、运行时快照与脱敏审计代理。 */

import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { VerifiedPrincipal } from "@assistant/context";
import type {
    McpConfigurationDto,
    McpDiscoveryDto,
    McpSkillDiscoveryDto,
    McpSkillReview,
} from "@assistant/contracts";
import type { McpToolCandidate } from "@assistant/mcp-client-runtime";
import { createRestrictedMcpFetch, parseMcpSkillApprovals } from "@assistant/mcp-client-runtime";
import {
    discoverHttpMcpConnection,
    discoverHttpMcpSkills,
    readHttpMcpDeploymentConfig,
    type HttpMcpConfiguration,
    type HttpMcpServer,
} from "../../composition/http-mcp-bootstrap.js";
import { ServiceError } from "../../shared/errors.js";
import {
    connectionConflict,
    type McpConnectionRepository,
    type McpAuthProfile,
    type McpRegistryState,
} from "./connection-repository.js";

const revisionSchema = z.number().int().min(0);
const inputSchema = z
    .object({
        revision: revisionSchema,
        serverId: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
        name: z.string().trim().min(1).max(100),
        endpoint: z.string().url().max(2000),
        authProfileId: z.string().min(1).max(64),
    })
    .strict();
const profileSchema = z
    .object({
        id: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
        label: z.string().min(1).max(100),
        origin: z.string().url(),
        authentication: z.enum(["none", "bearer", "current-user", "local-delegation"]),
        localDemoHttp: z.boolean().default(false),
        bearerTokenEnv: z
            .string()
            .regex(/^[A-Z][A-Z0-9_]{0,99}$/)
            .optional(),
        discoveryTokenEnv: z
            .string()
            .regex(/^[A-Z][A-Z0-9_]{0,99}$/)
            .optional(),
        requireWriteProof: z.boolean().optional(),
    })
    .strict();

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** 认证绑定与维护迁移共用地址指纹，避免加密票证脱离原目标。 */
export function mcpTargetFingerprint(
    entry: McpRegistryState["connections"][number],
    server: HttpMcpServer,
) {
    return hash({
        bindingId: entry.bindingId ?? `legacy:${server.serverId}`,
        endpoint: server.endpoint,
        authProfileId: entry.authProfileId,
        authentication: server.authentication,
        localDemoHttp: server.localDemoHttp,
        discoveryTokenEnv: server.discoveryTokenEnv,
        requireWriteProof: server.requireWriteProof,
    });
}

const invalid = (message: string) => new ServiceError("MCP_CONFIGURATION_INVALID", message, 400);
const auditQuerySchema = z
    .object({
        serverId: z
            .string()
            .regex(/^[a-z0-9][a-z0-9._-]{1,63}$/)
            .optional(),
        limit: z.coerce.number().int().min(1).max(100).default(10),
        before: z.string().max(256).optional(),
        tool: z
            .string()
            .regex(/^[a-z][a-z0-9_]{0,63}$/)
            .optional(),
        status: z.enum(["processed", "blocked"]).optional(),
        from: z.string().datetime().optional(),
        to: z.string().datetime().optional(),
    })
    .strict();
const auditRecordSchema = z
    .object({
        event: z.literal("data_protection"),
        tool: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
        policyDigest: z.string().regex(/^[a-f0-9]{64}$/),
        policySnapshot: z
            .object({
                version: z.string().min(1).max(100),
                rules: z
                    .array(
                        z
                            .object({
                                target: z.string().min(1).max(500),
                                action: z.string().min(1).max(100),
                                description: z.string().min(1).max(4000),
                            })
                            .strict(),
                    )
                    .max(100),
            })
            .strict(),
        status: z.enum(["processed", "blocked"]),
        removed: z.number().int().min(0).max(50000),
        masked: z.number().int().min(0).max(50000),
        id: z.string().uuid(),
        timestamp: z.string().datetime(),
        tenantRef: z.string().regex(/^[a-f0-9]{64}$/),
        actorRef: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict();
const auditResponseSchema = z
    .object({
        items: z.array(auditRecordSchema).max(100),
        nextCursor: z.string().max(256).optional(),
    })
    .strict();

/** 管理员控制面：变更先持久化再发布 runtime 快照，避免运行中读到半套配置。 */
export class McpConnectionService {
    private state!: McpRegistryState;
    private readonly discoveries = new Map<
        string,
        {
            owner: string;
            serverId: string;
            fingerprint: string;
            expiresAt: number;
            tools: readonly McpToolCandidate[];
        }
    >();
    private readonly testing = new Set<string>();
    private readonly testedAt = new Map<string, number>();
    private readonly skillDiscoveries = new Map<
        string,
        {
            owner: string;
            serverId: string;
            fingerprint: string;
            expiresAt: number;
            review: McpSkillReview;
        }
    >();
    private readonly deploymentProfiles: McpAuthProfile[];
    private readonly testStatuses = new Map<
        string,
        { fingerprint: string; expiresAt: number; status: string }
    >();
    statusProvider: (principal: VerifiedPrincipal) => readonly Record<string, unknown>[] = () => [];
    currentUserCredentialFor?: (principal: VerifiedPrincipal, serverId: string) => Promise<string>;

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly repository: McpConnectionRepository,
        private readonly environment: NodeJS.ProcessEnv,
        private readonly seed: () => HttpMcpConfiguration | undefined,
        private readonly discover: (
            config: HttpMcpConfiguration,
        ) => Promise<readonly McpToolCandidate[]> = discoverHttpMcpConnection,
        private readonly now: () => number = Date.now,
        private readonly discoverSkills: (
            config: HttpMcpConfiguration,
        ) => Promise<McpSkillReview> = discoverHttpMcpSkills,
        private readonly owner?: { tenantId: string; userId: string; prefix: string },
    ) {
        this.deploymentProfiles = z
            .array(profileSchema)
            .max(50)
            .parse(JSON.parse(environment["MCP_AUTH_PROFILES"] ?? "[]"));
        if (
            new Set(this.deploymentProfiles.map((p) => p.id)).size !==
                this.deploymentProfiles.length ||
            this.deploymentProfiles.some((p) => p.id === "public")
        )
            throw invalid("部署认证配置标识重复。");
        for (const profile of this.deploymentProfiles) {
            if (new URL(profile.origin).origin !== profile.origin)
                throw invalid("认证配置必须绑定完整 Origin。");
        }
    }

    /** 初始化依赖与当前状态。 */
    async initialize() {
        if (this.owner) {
            this.state = await this.repository.initialize(() => ({
                revision: 0,
                connections: [],
                profiles: [],
            }));
            this.runtimeConfiguration();
            return;
        }
        this.state = await this.repository.initialize(() => {
            let initial: HttpMcpConfiguration | undefined;
            try {
                initial = this.seed();
            } catch {
                console.error(
                    "MCP bootstrap configuration could not be imported; starting with no connections.",
                );
            }
            const profiles: McpAuthProfile[] = [];
            const connections = (initial?.servers ?? []).map((config) => {
                const {
                    authentication,
                    localDemoHttp,
                    bearerTokenEnv,
                    discoveryTokenEnv,
                    requireWriteProof,
                } = config;
                const profile: McpAuthProfile = {
                    id: `import-${hash(config).slice(0, 16)}`,
                    label: `${config.serverId} · 既有认证`,
                    origin: new URL(config.endpoint).origin,
                    authentication,
                    localDemoHttp,
                    ...(bearerTokenEnv === undefined ? {} : { bearerTokenEnv }),
                    ...(discoveryTokenEnv === undefined ? {} : { discoveryTokenEnv }),
                    ...(requireWriteProof === undefined ? {} : { requireWriteProof }),
                };
                profiles.push(profile);
                return { config, authProfileId: profile.id };
            });
            return { revision: 0, profiles, connections };
        });
        // Existing environment approvals remain a bootstrap source until this registry is saved.
        // Explicit null persists a revocation and must never fall back to the environment.
        const legacySkills = this.state.connections.some(
            (entry) => entry.config.skillApproval === undefined,
        )
            ? parseMcpSkillApprovals(this.environment["MCP_SKILL_APPROVALS"])
            : [];
        for (const entry of this.state.connections) {
            if (entry.config.skillApproval !== undefined) continue;
            const legacy = legacySkills.find(
                (item) =>
                    item.serverId === entry.config.serverId &&
                    item.endpoint === entry.config.endpoint,
            );
            entry.config.skillApproval = legacy
                ? {
                      catalogDigest: legacy.catalogDigest,
                      ...(legacy.skillNames ? { skillNames: [...legacy.skillNames] } : {}),
                  }
                : null;
        }
        // Invalid persisted data must never silently grant stale tools.
        this.runtimeConfiguration();
    }

    /** 合并持久化 profile 与部署 MCP_AUTH_PROFILES，供 effective 校验 Origin。 */
    private profiles() {
        const profiles = new Map(this.state.profiles.map((p) => [p.id, p]));
        for (const profile of this.deploymentProfiles) profiles.set(profile.id, profile);
        return [...profiles.values()];
    }

    /** 校验平台管理员权限，不满足时拒绝访问。 */
    private admin(principal: VerifiedPrincipal) {
        if (this.owner) {
            if (principal.id !== this.owner.userId || principal.tenantId !== this.owner.tenantId)
                throw new ServiceError("FORBIDDEN", "Personal MCP owner mismatch.", 403);
            return;
        }
        if (!principal.permissionScopes.includes("platform:admin"))
            throw new ServiceError("FORBIDDEN", "需要平台管理员权限。", 403);
    }
    auditCredentialFor?: (principal: VerifiedPrincipal, serverId: string) => Promise<string>;

    /** 代理查询 MCP Server 侧 data_protection 审计（需管理员与有效 Bearer）。 */
    async protectionAudit(input: Record<string, unknown>, principal: VerifiedPrincipal) {
        this.admin(principal);
        const parsed = auditQuerySchema.safeParse(input);
        if (
            !parsed.success ||
            (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to)
        )
            throw new ServiceError("INVALID_INPUT", "审计查询条件不合法。", 400);
        const candidates = this.runtimeConfiguration().servers.filter((entry) => entry.enabled);
        const serverId =
            parsed.data.serverId ??
            (this.environment["MCP_AUDIT_SERVER_ID"]?.trim() ||
                (candidates.length === 1 ? candidates[0]!.serverId : ""));
        if (
            !serverId ||
            (this.environment["NODE_ENV"] === "production" &&
                this.repository.persistence !== "postgres")
        )
            throw new ServiceError("AUDIT_SOURCE_REQUIRED", "请选择已启用的 MCP 审计来源。", 400);
        const server = this.runtimeConfiguration().servers.find(
            (entry) => entry.serverId === serverId && entry.enabled,
        );
        if (!server) throw new ServiceError("AUDIT_UNAVAILABLE", "审计来源未启用。", 503);
        let token: string;
        if (server.authentication === "current-user") {
            // 业务审计也不能借用旧连接级票证，管理员须具备自己的业务审计授权。
            if (!this.auditCredentialFor)
                throw new ServiceError("MCP_AUTH_REQUIRED", "请先授权本人的业务账号。", 403);
            token = await this.auditCredentialFor(principal, serverId);
        } else {
            token =
                this.state.tokens?.[serverId] ??
                (server.bearerTokenEnv
                    ? (this.environment[server.bearerTokenEnv]?.trim() ?? "")
                    : "");
        }
        if (!token || token.length > 16384 || /[\r\n]/.test(token))
            throw new ServiceError("MCP_AUTH_REQUIRED", "请配置有审计权限的 MCP 访问凭证。", 403);
        await this.repository.auditProtectionRead(principal, serverId);
        const query = { ...parsed.data };
        delete query.serverId;
        const body = JSON.stringify(query);
        try {
            const endpoint = new URL("/admin/protection-audit/query", server.endpoint).toString();
            const restrictedFetch = createRestrictedMcpFetch({ ...server, endpoint });
            const response = await restrictedFetch(endpoint, {
                method: "POST",
                headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
                body,
                signal: AbortSignal.timeout(5000),
            });
            if (response.status === 401 || response.status === 403)
                throw new ServiceError("FORBIDDEN", "MCP 凭证无效或没有业务审计权限。", 403);
            if (response.status === 404 || response.status === 405)
                throw new ServiceError(
                    "AUDIT_UNSUPPORTED",
                    "该 MCP 未提供兼容的脱敏审计接口。",
                    404,
                );
            if (!response.ok) throw new Error("Audit source unavailable.");
            return auditResponseSchema.parse(await response.json());
        } catch (error) {
            if (error instanceof ServiceError) throw error;
            throw new ServiceError(
                "AUDIT_UNAVAILABLE",
                "审计来源不可用，请联系管理员检查配置。",
                503,
            );
        }
    }

    /** Zod 解析管理 API 入参，失败统一为 MCP_CONFIGURATION_INVALID。 */
    private parse<T>(schema: z.ZodType<T>, input: unknown): T {
        const parsed = schema.safeParse(input);
        if (!parsed.success) throw invalid("配置参数不合法，请检查输入。");
        return parsed.data;
    }

    /** 乐观锁：请求 revision 须与 registry 当前 revision 一致。 */
    private version(revision: number) {
        if (revision !== this.state.revision) throw connectionConflict();
    }

    /** 按 serverId 查找连接条目，不存在则 404。 */
    private entry(id: string) {
        const entry = this.state.connections.find((c) => c.config.serverId === id);
        if (!entry) throw new ServiceError("NOT_FOUND", "MCP 连接不存在。", 404);
        return entry;
    }

    /** 将存储的连接与 authProfile 合并为 HttpMcpServer（含 allowedHosts 与认证模式）。 */
    private effective(config: HttpMcpServer, profileId: string): HttpMcpServer {
        const url = new URL(config.endpoint);
        if (this.owner && !["public", "personal-token"].includes(profileId))
            throw invalid("Unsupported personal authentication.");
        if (
            profileId === "public" ||
            profileId === "access-token" ||
            (this.owner && profileId === "personal-token")
        ) {
            if (url.protocol !== "https:") throw invalid("公开连接必须使用 HTTPS。");
            return {
                serverId: config.serverId,
                ...(config.name ? { name: config.name } : {}),
                endpoint: config.endpoint,
                allowedHosts: [url.host],
                enabled: config.enabled,
                authentication:
                    profileId === "personal-token" || profileId === "access-token"
                        ? "bearer"
                        : "none",
                ...(["personal-token", "access-token"].includes(profileId)
                    ? { bearerTokenEnv: "STORED_MCP_CREDENTIAL" }
                    : {}),
                localDemoHttp: false,
                approvals: config.approvals,
                skillApproval: config.skillApproval ?? null,
            };
        }
        const profile = this.profiles().find((p) => p.id === profileId);
        if (!profile || url.origin !== profile.origin)
            throw invalid("服务地址与批准的认证配置不匹配。");
        const {
            authentication,
            localDemoHttp,
            bearerTokenEnv,
            discoveryTokenEnv,
            requireWriteProof,
        } = profile;
        return {
            serverId: config.serverId,
            ...(config.name ? { name: config.name } : {}),
            endpoint: config.endpoint,
            allowedHosts: [url.host],
            enabled: config.enabled,
            approvals: config.approvals,
            skillApproval: config.skillApproval ?? null,
            authentication,
            localDemoHttp,
            ...(bearerTokenEnv === undefined ? {} : { bearerTokenEnv }),
            ...(discoveryTokenEnv === undefined ? {} : { discoveryTokenEnv }),
            ...(requireWriteProof === undefined ? {} : { requireWriteProof }),
        };
    }

    /** 个人认证始终按当前用户取票证，不使用历史连接级或环境发现票证兜底。 */
    private runtimeServer(config: HttpMcpServer, profileId: string): HttpMcpServer {
        const server = this.effective(config, profileId);
        if (server.authentication === "current-user") delete server.discoveryTokenEnv;
        return server;
    }

    /** 列出各连接的运行时 server 配置及目标指纹，供账号绑定迁移比对。 */
    accountTargets() {
        return this.state.connections.map((entry) => {
            const server = this.runtimeServer(entry.config, entry.authProfileId);
            return {
                server,
                fingerprint: mcpTargetFingerprint(entry, server),
            };
        });
    }

    /** 由 registry 连接列表构造 HttpMcpConfiguration，并注入 readCredential 等回调。 */
    private configuration(
        servers: HttpMcpServer[],
        state = this.state,
        principal?: VerifiedPrincipal,
    ): HttpMcpConfiguration {
        const configuration = readHttpMcpDeploymentConfig({
            ...this.environment,
            MCP_HTTP_SERVERS: JSON.stringify(servers),
        })!;
        if (this.owner) {
            const owner = this.owner;
            configuration.secret = hash([owner.tenantId, owner.userId, state.revision]);
            return {
                ...configuration,
                readCredential: (id, identity) => {
                    if (
                        identity &&
                        (identity.principalId !== owner.userId ||
                            identity.tenantId !== owner.tenantId)
                    )
                        return Promise.reject(
                            new ServiceError("FORBIDDEN", "Personal MCP owner mismatch.", 403),
                        );
                    const raw = id.startsWith(owner.prefix) ? id.slice(owner.prefix.length) : id;
                    const token = state.tokens?.[raw];
                    if (!token || state !== this.state)
                        return Promise.reject(
                            new ServiceError(
                                "MCP_AUTH_REQUIRED",
                                "Personal MCP credential changed or missing.",
                                403,
                            ),
                        );
                    return Promise.resolve(token);
                },
            };
        }
        return {
            ...configuration,
            credentialRevision: state.revision,
            ...(principal
                ? {
                      readCurrentUserDiscoveryCredential: async (serverId: string) => {
                          // 专用凭证只用于管理员元数据发现；Run 由独立主体回调取本人业务凭证。
                          if (state !== this.state) throw invalid("MCP credential changed.");
                          const entry = state.connections.find(
                              (candidate) => candidate.config.serverId === serverId,
                          );
                          const reference = entry
                              ? this.effective(entry.config, entry.authProfileId).discoveryTokenEnv
                              : undefined;
                          if (reference) {
                              const token = this.environment[reference]?.trim();
                              if (
                                  !token ||
                                  token.length < 32 ||
                                  token.length > 8192 ||
                                  /\s/.test(token)
                              )
                                  throw new ServiceError(
                                      "MCP_AUTH_REQUIRED",
                                      "管理发现凭证未配置，请检查部署设置。",
                                      403,
                                  );
                              return token;
                          }
                          try {
                              if (!this.currentUserCredentialFor)
                                  throw new ServiceError(
                                      "MCP_AUTH_REQUIRED",
                                      "缺少业务授权。",
                                      403,
                                  );
                              return await this.currentUserCredentialFor(principal, serverId);
                          } catch (error) {
                              if (
                                  error instanceof ServiceError &&
                                  error.code === "MCP_AUTH_REQUIRED"
                              )
                                  throw new ServiceError(
                                      "MCP_AUTH_REQUIRED",
                                      "此 MCP 尚未配置独立管理发现凭证。请配置发现凭证，或在当前管理页设置本人的业务票证后发现。",
                                      403,
                                  );
                              throw error;
                          }
                      },
                  }
                : {}),
            readCredential: (id) => {
                if (state !== this.state) return Promise.reject(invalid("MCP credential changed."));
                const server = servers.find((entry) => entry.serverId === id);
                if (server?.authentication === "current-user")
                    return Promise.reject(
                        new ServiceError(
                            "MCP_AUTH_REQUIRED",
                            "当前用户认证不能使用共享连接票证。",
                            403,
                        ),
                    );
                const token =
                    state.tokens?.[id] ??
                    (server?.bearerTokenEnv ? this.environment[server.bearerTokenEnv] : undefined);
                if (!token || /[\r\n]/.test(token))
                    return Promise.reject(
                        new ServiceError("MCP_AUTH_REQUIRED", "请配置 MCP 访问令牌。", 403),
                    );
                return Promise.resolve(token);
            },
        };
    }

    /** 当前进程可见的 MCP 运行时配置（含个人连接 serverId 前缀）。 */
    runtimeConfiguration(): HttpMcpConfiguration {
        const servers = this.state.connections.map((c) =>
            this.runtimeServer(c.config, c.authProfileId),
        );
        return this.configuration(
            this.owner
                ? servers.map((server) => ({
                      ...server,
                      serverId: this.owner!.prefix + server.serverId,
                  }))
                : servers,
        );
    }

    /** 列出当前状态。 */
    list(principal: VerifiedPrincipal): McpConfigurationDto {
        this.admin(principal);
        const statuses = this.statusProvider(principal);

        /** 结合最近测试结果与 statusProvider 返回连接展示状态。 */
        const observedStatus = (id: string, enabled: boolean) => {
            if (!enabled) return "disabled";
            const tested = this.testStatuses.get(
                JSON.stringify([principal.tenantId, principal.id, id]),
            );
            if (
                tested &&
                tested.expiresAt > this.now() &&
                tested.fingerprint === hash(this.entry(id))
            )
                return tested.status;
            const value = statuses.find((s) => s["serverId"] === id)?.["status"];
            return typeof value === "string" ? value : enabled ? "disconnected" : "disabled";
        };
        return {
            revision: this.state.revision,
            persistence: this.repository.persistence,
            authProfiles: [
                {
                    id: "public",
                    label: "公开服务（不发送凭证）",
                    origin: "公网 HTTPS",
                    authentication: "none",
                },
                ...(this.owner
                    ? [
                          {
                              id: "personal-token",
                              label: "个人访问票证",
                              origin: "HTTPS",
                              authentication: "bearer",
                          },
                      ]
                    : []),
                ...(!this.owner
                    ? [
                          {
                              id: "access-token",
                              label: "访问令牌",
                              origin: "HTTPS",
                              authentication: "bearer",
                          },
                      ]
                    : []),
                ...this.profiles().map(({ id, label, origin, authentication }) => ({
                    id,
                    label,
                    origin,
                    authentication,
                })),
            ],
            connections: this.state.connections.map(({ config, authProfileId }) => ({
                serverId: config.serverId,
                tokenConfigured:
                    this.runtimeServer(config, authProfileId).authentication !== "current-user" &&
                    Boolean(this.state.tokens?.[config.serverId]),
                name: config.name ?? config.serverId,
                endpoint: config.endpoint,
                authProfileId,
                authentication: this.runtimeServer(config, authProfileId).authentication,
                enabled: config.enabled,
                approvals: structuredClone(config.approvals),
                skillApproval: config.skillApproval
                    ? {
                          catalogDigest: config.skillApproval.catalogDigest,
                          ...(config.skillApproval.skillNames === undefined
                              ? {}
                              : { skillNames: [...config.skillApproval.skillNames] }),
                      }
                    : null,
                status: observedStatus(config.serverId, config.enabled),
            })),
        };
    }

    /** 递增 revision 并持久化；提交前校验 LangChain Tool 名唯一与 HTTP 配置可解析。 */
    private async commit(
        next: McpRegistryState,
        principal: VerifiedPrincipal,
        action: string,
        id: string,
    ) {
        const previous = this.state.revision;
        next.revision = previous + 1;
        // Validate before the durable commit; no secret values are persisted.
        const toolNames = new Set<string>();
        for (const entry of next.connections.filter((c) => c.config.enabled)) {
            for (const approval of entry.config.approvals) {
                const name =
                    `mcp_${this.owner?.prefix ?? ""}${entry.config.serverId}_${approval.toolName}`.replaceAll(
                        /[^a-zA-Z0-9_-]/g,
                        "_",
                    );
                if (name.length > 128 || toolNames.has(name))
                    throw invalid("工具标识过长或发生冲突，请调整连接标识或批准清单。");
                toolNames.add(name);
            }
        }
        readHttpMcpDeploymentConfig({
            ...this.environment,
            MCP_HTTP_SERVERS: JSON.stringify(
                next.connections.map((c) => this.runtimeServer(c.config, c.authProfileId)),
            ),
        });
        await this.repository.save(next, previous, principal, action, id);
        this.state = next;
        for (const [key, value] of this.discoveries)
            if (value.serverId === id || value.expiresAt <= this.now())
                this.discoveries.delete(key);
        for (const [key, value] of this.skillDiscoveries)
            if (value.serverId === id || value.expiresAt <= this.now())
                this.skillDiscoveries.delete(key);
        return this.list(principal);
    }

    /** 保存当前状态。 */
    async save(input: unknown, principal: VerifiedPrincipal, existingId?: string) {
        this.admin(principal);
        const value = this.parse(
            inputSchema.extend({
                token: z
                    .string()
                    .trim()
                    .min(1)
                    .max(8192)
                    .regex(/^[^\r\n]+$/)
                    .optional(),
            }),
            input,
        );
        if (this.owner && value.serverId.length > 37)
            throw invalid("Personal server ID is limited to 37 characters.");
        this.version(value.revision);
        if (existingId && existingId !== value.serverId) throw invalid("连接标识不能修改。");
        const old = existingId ? this.entry(existingId) : undefined;
        if (!existingId && this.state.connections.some((c) => c.config.serverId === value.serverId))
            throw invalid("连接标识已存在。");
        if (!existingId && this.state.connections.length >= 50)
            throw invalid("最多配置 50 个连接。");
        const token = "token" in value && typeof value.token === "string" ? value.token : undefined;
        const currentUser =
            this.effective(
                {
                    serverId: value.serverId,
                    endpoint: value.endpoint,
                    enabled: false,
                    approvals: [],
                    authentication: "none",
                    localDemoHttp: false,
                    allowedHosts: [],
                },
                value.authProfileId,
            ).authentication === "current-user";
        if (currentUser && token)
            throw invalid("当前用户认证请在“我的 MCP 连接”中绑定本人票证，不能保存共享连接票证。");
        const previousToken =
            !currentUser &&
            old?.config.endpoint === value.endpoint &&
            old.authProfileId === value.authProfileId
                ? this.state.tokens?.[value.serverId]
                : undefined;
        if (
            ["personal-token", "access-token"].includes(value.authProfileId) &&
            !token &&
            !previousToken
        )
            throw invalid("Access token is required.");
        const sameTarget =
            old?.config.endpoint === value.endpoint &&
            old.authProfileId === value.authProfileId &&
            (!token || token === previousToken);
        const config = this.effective(
            {
                serverId: value.serverId,
                name: value.name,
                endpoint: value.endpoint,
                allowedHosts: [],
                enabled: sameTarget ? old.config.enabled : false,
                approvals: sameTarget ? old.config.approvals : [],
                skillApproval: sameTarget ? (old.config.skillApproval ?? null) : null,
                authentication: "none",
                localDemoHttp: false,
            },
            value.authProfileId,
        );
        const next = structuredClone(this.state);
        {
            next.tokens ??= {};
            if (value.authProfileId !== "public" && (token || previousToken)) {
                next.tokens[value.serverId] = token ?? previousToken!;
            } else delete next.tokens[value.serverId];
        }
        next.connections = next.connections.filter((c) => c.config.serverId !== value.serverId);
        next.connections.push({
            config,
            authProfileId: value.authProfileId,
            bindingId: sameTarget ? (old.bindingId ?? `legacy:${value.serverId}`) : randomUUID(),
        });
        return this.commit(
            next,
            principal,
            old ? "mcp.connection.updated" : "mcp.connection.created",
            value.serverId,
        );
    }

    /** 设置启用。 */
    async setEnabled(id: string, input: unknown, principal: VerifiedPrincipal) {
        this.admin(principal);
        const value = this.parse(
            z.object({ revision: revisionSchema, enabled: z.boolean() }).strict(),
            input,
        );
        this.version(value.revision);
        this.entry(id);
        const next = structuredClone(this.state);
        const entry = next.connections.find((c) => c.config.serverId === id)!;
        if (value.enabled && entry.config.approvals.length === 0 && !entry.config.skillApproval)
            throw invalid("请先发现并批准工具或 Skills。");
        entry.config.enabled = value.enabled;
        return this.commit(
            next,
            principal,
            value.enabled ? "mcp.connection.enabled" : "mcp.connection.disabled",
            id,
        );
    }

    /** 移除当前状态。 */
    async remove(id: string, input: unknown, principal: VerifiedPrincipal) {
        this.admin(principal);
        const value = this.parse(z.object({ revision: revisionSchema }).strict(), input);
        this.version(value.revision);
        this.entry(id);
        const next = structuredClone(this.state);
        next.connections = next.connections.filter((c) => c.config.serverId !== id);
        if (next.tokens) delete next.tokens[id];
        return this.commit(next, principal, "mcp.connection.removed", id);
    }

    /** 验证当前状态。 */
    async test(id: string, input: unknown, principal: VerifiedPrincipal): Promise<McpDiscoveryDto> {
        this.admin(principal);
        const value = this.parse(z.object({ revision: revisionSchema }).strict(), input);
        this.version(value.revision);
        const entry = this.entry(id);
        if (this.testing.has(id) || this.now() - (this.testedAt.get(id) ?? -Infinity) < 3000)
            throw new ServiceError("RATE_LIMITED", "请稍后再测试此连接。", 429);
        this.testing.add(id);
        this.testedAt.set(id, this.now());
        const statusKey = JSON.stringify([principal.tenantId, principal.id, id]);
        // 有效期与发现缓存一致，配置变化后不沿用旧测试结果。
        for (const [key, status] of this.testStatuses)
            if (status.expiresAt <= this.now()) this.testStatuses.delete(key);
        try {
            const config = this.runtimeServer(
                { ...entry.config, enabled: true },
                entry.authProfileId,
            );
            const configuration = this.configuration([config], this.state, principal);
            const tools = await this.discover(configuration);
            this.version(value.revision);
            if (tools.length > 200 || new Set(tools.map((t) => t.name)).size !== tools.length)
                throw invalid("发现的工具数量或标识不合法。");
            for (const [key, cached] of this.discoveries)
                if (cached.serverId === id || cached.expiresAt <= this.now())
                    this.discoveries.delete(key);
            const discoveryId = randomUUID();
            this.testStatuses.set(statusKey, {
                fingerprint: hash(entry),
                expiresAt: this.now() + 600000,
                status: "ready",
            });
            this.discoveries.set(discoveryId, {
                owner: `${principal.tenantId}:${principal.id}`,
                serverId: id,
                fingerprint: hash(entry),
                expiresAt: this.now() + 600000,
                tools,
            });
            return {
                discoveryId,
                revision: this.state.revision,
                testedAt: new Date(this.now()).toISOString(),
                tools: tools.map((t) => ({
                    toolName: t.name,
                    description: t.description,
                    schemaDigest: t.schemaDigest,
                    riskLevel: t.riskLevel,
                    inputSchema: t.inputSchema,
                    outputSchema: t.outputSchema,
                    approved: entry.config.approvals.some(
                        (a) =>
                            a.toolName === t.name &&
                            a.schemaDigest === t.schemaDigest &&
                            a.riskLevel === t.riskLevel,
                    ),
                })),
            };
        } catch (error) {
            this.testStatuses.set(statusKey, {
                fingerprint: hash(entry),
                expiresAt: this.now() + 600000,
                status: "unavailable",
            });
            if (error instanceof ServiceError) throw error;
            throw new ServiceError(
                "MCP_CONNECTION_FAILED",
                "连接或工具发现失败，请检查地址、认证配置及服务状态。",
                502,
            );
        } finally {
            this.testing.delete(id);
        }
    }

    /** 构造单连接 Skill 发现用的 HttpMcpConfiguration。 */
    private skillConfiguration(id: string, principal: VerifiedPrincipal): HttpMcpConfiguration {
        const entry = this.entry(id);
        const config = this.runtimeServer({ ...entry.config, enabled: true }, entry.authProfileId);
        if (!["current-user", "bearer"].includes(config.authentication))
            throw invalid("Skills 仅支持当前用户或访问票证认证的 MCP 连接。");
        return this.configuration([config], this.state, principal);
    }

    /** Skill 依赖的 Tool 须已全部以 read 风险级别批准，否则列入 blockedNames。 */
    private blockedSkills(review: McpSkillReview, config: HttpMcpServer) {
        return review.skills
            .filter((skill) =>
                skill.tools.some(
                    (name) =>
                        !config.approvals.some(
                            (tool) => tool.toolName === name && tool.riskLevel === "read",
                        ),
                ),
            )
            .map((skill) => skill.name);
    }

    /** 验证技能。 */
    async testSkills(
        id: string,
        input: unknown,
        principal: VerifiedPrincipal,
    ): Promise<McpSkillDiscoveryDto> {
        this.admin(principal);
        const value = this.parse(z.object({ revision: revisionSchema }).strict(), input);
        this.version(value.revision);
        const entry = this.entry(id);
        const key = `skills:${id}`;
        if (this.testing.has(key) || this.now() - (this.testedAt.get(key) ?? -Infinity) < 3000)
            throw new ServiceError("RATE_LIMITED", "请稍后再发现 Skills。", 429);
        this.testing.add(key);
        this.testedAt.set(key, this.now());
        try {
            const review = await this.discoverSkills(this.skillConfiguration(id, principal));
            this.version(value.revision);
            this.admin(principal);
            for (const [cachedId, cached] of this.skillDiscoveries)
                if (cached.serverId === id || cached.expiresAt <= this.now())
                    this.skillDiscoveries.delete(cachedId);
            const discoveryId = randomUUID();
            this.skillDiscoveries.set(discoveryId, {
                owner: `${principal.tenantId}:${principal.id}`,
                serverId: id,
                fingerprint: hash(entry),
                expiresAt: this.now() + 600000,
                review,
            });
            const approval = entry.config.skillApproval;
            return {
                ...review,
                discoveryId,
                revision: this.state.revision,
                testedAt: new Date(this.now()).toISOString(),
                approvedNames:
                    approval?.catalogDigest === review.catalogDigest
                        ? review.skills
                              .filter(
                                  (skill) =>
                                      !approval.skillNames ||
                                      approval.skillNames.includes(skill.name),
                              )
                              .map((skill) => skill.name)
                        : [],
                blockedNames: this.blockedSkills(review, entry.config),
            };
        } catch (error) {
            if (error instanceof ServiceError) throw error;
            throw new ServiceError(
                "MCP_SKILL_DISCOVERY_FAILED",
                "Skill 发现失败，请检查资源发布、文档格式及工具契约。",
                502,
            );
        } finally {
            this.testing.delete(key);
        }
    }

    /** 批准技能。 */
    async approveSkills(id: string, input: unknown, principal: VerifiedPrincipal) {
        this.admin(principal);
        const value = this.parse(
            z
                .object({
                    revision: revisionSchema,
                    discoveryId: z.string().uuid(),
                    skillNames: z
                        .array(
                            z
                                .string()
                                .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
                                .max(64),
                        )
                        .min(1)
                        .max(32),
                })
                .strict(),
            input,
        );
        this.version(value.revision);
        const entry = this.entry(id);
        const cached = this.skillDiscoveries.get(value.discoveryId);
        if (
            !cached ||
            cached.owner !== `${principal.tenantId}:${principal.id}` ||
            cached.serverId !== id ||
            cached.fingerprint !== hash(entry) ||
            cached.expiresAt <= this.now()
        )
            throw invalid("Skill 发现结果已失效，请重新发现。");
        const names = new Set(value.skillNames);
        const blocked = new Set(this.blockedSkills(cached.review, entry.config));
        if (
            names.size !== value.skillNames.length ||
            value.skillNames.some(
                (name) =>
                    blocked.has(name) || !cached.review.skills.some((skill) => skill.name === name),
            )
        )
            throw invalid("只能批准本次发现且只读工具依赖已批准的 Skills。");
        // Re-read before committing: approval must bind exactly the documents the administrator reviewed.
        let fresh: McpSkillReview;
        try {
            fresh = await this.discoverSkills(this.skillConfiguration(id, principal));
        } catch {
            throw new ServiceError(
                "MCP_SKILL_DISCOVERY_FAILED",
                "无法重新核验 Skill 内容，请重新发现后审批。",
                502,
            );
        }
        this.version(value.revision);
        this.admin(principal);
        if (cached.expiresAt <= this.now() || hash(fresh) !== hash(cached.review))
            throw invalid("Skill 内容已变化，请重新发现并审核。");
        const next = structuredClone(this.state);
        const target = next.connections.find((connection) => connection.config.serverId === id)!;
        target.config.skillApproval = {
            catalogDigest: fresh.catalogDigest,
            skillNames: [...names].sort(),
        };
        target.config.enabled = true;
        return this.commit(next, principal, "mcp.skills.approved", id);
    }

    /** 撤销已批准的 Skill 目录绑定（显式 null，不回退环境变量）。 */
    async revokeSkills(id: string, input: unknown, principal: VerifiedPrincipal) {
        this.admin(principal);
        const value = this.parse(z.object({ revision: revisionSchema }).strict(), input);
        this.version(value.revision);
        this.entry(id);
        const next = structuredClone(this.state);
        next.connections.find(
            (connection) => connection.config.serverId === id,
        )!.config.skillApproval = null;
        return this.commit(next, principal, "mcp.skills.revoked", id);
    }

    /** 批准当前状态。 */
    async approve(id: string, input: unknown, principal: VerifiedPrincipal) {
        this.admin(principal);
        const value = this.parse(
            z
                .object({
                    revision: revisionSchema,
                    discoveryId: z.string().uuid(),
                    toolNames: z.array(z.string().min(1).max(128)).min(1).max(200),
                })
                .strict(),
            input,
        );
        this.version(value.revision);
        const entry = this.entry(id);
        const discovery = this.discoveries.get(value.discoveryId);
        if (
            !discovery ||
            discovery.owner !== `${principal.tenantId}:${principal.id}` ||
            discovery.serverId !== id ||
            discovery.fingerprint !== hash(entry) ||
            discovery.expiresAt <= this.now()
        )
            throw invalid("发现结果已失效，请重新测试连接。");
        const names = new Set(value.toolNames);
        const tools = discovery.tools.filter((t) => names.has(t.name));
        if (tools.length !== names.size || names.size !== value.toolNames.length)
            throw invalid("只能批准本次发现的工具。");
        const next = structuredClone(this.state);
        const target = next.connections.find((c) => c.config.serverId === id)!;
        target.config.approvals = tools.map((t) => ({
            toolName: t.name,
            schemaDigest: t.schemaDigest,
            riskLevel: t.riskLevel,
        }));
        target.config.enabled = true;
        return this.commit(next, principal, "mcp.tools.approved", id);
    }
}
