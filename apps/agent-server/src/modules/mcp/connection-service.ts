import { createHash, createHmac, randomUUID } from "node:crypto";
import { z } from "zod";
import type { VerifiedPrincipal } from "@assistant/context";
import type { McpConfigurationDto, McpDiscoveryDto } from "@assistant/contracts";
import type { McpToolCandidate } from "@assistant/mcp-client-runtime";
import { createRestrictedMcpFetch } from "@assistant/mcp-client-runtime";
import {
  discoverHttpMcpConnection,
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
const invalid = (message: string) => new ServiceError("MCP_CONFIGURATION_INVALID", message, 400);
const auditQuerySchema = z
  .object({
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

/** Administrator control plane. Configuration is persisted before publishing a new runtime snapshot. */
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
  private readonly deploymentProfiles: McpAuthProfile[];
  statusProvider: () => readonly Record<string, unknown>[] = () => [];
  constructor(
    private readonly repository: McpConnectionRepository,
    private readonly environment: NodeJS.ProcessEnv,
    private readonly seed: () => HttpMcpConfiguration | undefined,
    private readonly discover: (
      config: HttpMcpConfiguration,
    ) => Promise<readonly McpToolCandidate[]> = discoverHttpMcpConnection,
    private readonly now: () => number = Date.now,
  ) {
    this.deploymentProfiles = z
      .array(profileSchema)
      .max(50)
      .parse(JSON.parse(environment["MCP_AUTH_PROFILES"] ?? "[]"));
    if (
      new Set(this.deploymentProfiles.map((p) => p.id)).size !== this.deploymentProfiles.length ||
      this.deploymentProfiles.some((p) => p.id === "public")
    )
      throw invalid("部署认证配置标识重复。");
    for (const profile of this.deploymentProfiles) {
      if (new URL(profile.origin).origin !== profile.origin)
        throw invalid("认证配置必须绑定完整 Origin。");
    }
  }
  async initialize() {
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
    // Invalid persisted data must never silently grant stale tools.
    this.runtimeConfiguration();
  }
  private profiles() {
    const profiles = new Map(this.state.profiles.map((p) => [p.id, p]));
    for (const profile of this.deploymentProfiles) profiles.set(profile.id, profile);
    return [...profiles.values()];
  }
  private admin(principal: VerifiedPrincipal) {
    if (!principal.permissionScopes.includes("platform:admin"))
      throw new ServiceError("FORBIDDEN", "需要平台管理员权限。", 403);
  }
  async protectionAudit(input: Record<string, unknown>, principal: VerifiedPrincipal) {
    this.admin(principal);
    const parsed = auditQuerySchema.safeParse(input);
    if (
      !parsed.success ||
      (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to)
    )
      throw new ServiceError("INVALID_INPUT", "审计查询条件不合法。", 400);
    const serverId = this.environment["MCP_AUDIT_SERVER_ID"] ?? "";
    const secret = this.environment["MCP_AUDIT_SHARED_SECRET"] ?? "";
    if (
      !serverId ||
      secret.length < 64 ||
      secret === this.environment["MCP_DELEGATION_SECRET"] ||
      (this.environment["NODE_ENV"] === "production" && this.repository.persistence !== "postgres")
    )
      throw new ServiceError("AUDIT_UNAVAILABLE", "审计查询尚未配置。", 503);
    const server = this.runtimeConfiguration().servers.find(
      (entry) => entry.serverId === serverId && entry.enabled,
    );
    if (!server) throw new ServiceError("AUDIT_UNAVAILABLE", "审计来源未启用。", 503);
    await this.repository.auditProtectionRead(principal, serverId);
    const body = JSON.stringify(parsed.data);
    const now = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(
      JSON.stringify({
        iss: "assistant-audit",
        aud: serverId,
        sub: principal.id,
        tenant: principal.tenantId,
        iat: now,
        exp: now + 30,
        jti: randomUUID(),
        digest: createHash("sha256").update(body).digest("hex"),
      }),
    ).toString("base64url");
    const token = `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
    try {
      const endpoint = new URL("/admin/protection-audit/query", server.endpoint).toString();
      const restrictedFetch = createRestrictedMcpFetch({ ...server, endpoint });
      const response = await restrictedFetch(endpoint, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error("Audit source unavailable.");
      return auditResponseSchema.parse(await response.json());
    } catch {
      throw new ServiceError("AUDIT_UNAVAILABLE", "审计来源不可用，请联系管理员检查配置。", 503);
    }
  }
  private parse<T>(schema: z.ZodType<T>, input: unknown): T {
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw invalid("配置参数不合法，请检查输入。");
    return parsed.data;
  }
  private version(revision: number) {
    if (revision !== this.state.revision) throw connectionConflict();
  }
  private entry(id: string) {
    const entry = this.state.connections.find((c) => c.config.serverId === id);
    if (!entry) throw new ServiceError("NOT_FOUND", "MCP 连接不存在。", 404);
    return entry;
  }
  private effective(config: HttpMcpServer, profileId: string): HttpMcpServer {
    const url = new URL(config.endpoint);
    if (profileId === "public") {
      if (url.protocol !== "https:") throw invalid("公开连接必须使用 HTTPS。");
      return {
        serverId: config.serverId,
        ...(config.name ? { name: config.name } : {}),
        endpoint: config.endpoint,
        allowedHosts: [url.host],
        enabled: config.enabled,
        authentication: "none",
        localDemoHttp: false,
        approvals: config.approvals,
      };
    }
    const profile = this.profiles().find((p) => p.id === profileId);
    if (!profile || url.origin !== profile.origin)
      throw invalid("服务地址与批准的认证配置不匹配。");
    const { authentication, localDemoHttp, bearerTokenEnv, discoveryTokenEnv, requireWriteProof } =
      profile;
    return {
      serverId: config.serverId,
      ...(config.name ? { name: config.name } : {}),
      endpoint: config.endpoint,
      allowedHosts: [url.host],
      enabled: config.enabled,
      approvals: config.approvals,
      authentication,
      localDemoHttp,
      ...(bearerTokenEnv === undefined ? {} : { bearerTokenEnv }),
      ...(discoveryTokenEnv === undefined ? {} : { discoveryTokenEnv }),
      ...(requireWriteProof === undefined ? {} : { requireWriteProof }),
    };
  }
  runtimeConfiguration(): HttpMcpConfiguration {
    const servers = this.state.connections.map((c) => this.effective(c.config, c.authProfileId));
    return readHttpMcpDeploymentConfig({
      ...this.environment,
      MCP_HTTP_SERVERS: JSON.stringify(servers),
    })!;
  }
  list(principal: VerifiedPrincipal): McpConfigurationDto {
    this.admin(principal);
    const statuses = this.statusProvider();
    const observedStatus = (id: string, enabled: boolean) => {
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
        ...this.profiles().map(({ id, label, origin, authentication }) => ({
          id,
          label,
          origin,
          authentication,
        })),
      ],
      connections: this.state.connections.map(({ config, authProfileId }) => ({
        serverId: config.serverId,
        name: config.name ?? config.serverId,
        endpoint: config.endpoint,
        authProfileId,
        authentication: this.effective(config, authProfileId).authentication,
        enabled: config.enabled,
        approvals: structuredClone(config.approvals),
        status: observedStatus(config.serverId, config.enabled),
      })),
    };
  }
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
        const name = `mcp_${entry.config.serverId}_${approval.toolName}`.replaceAll(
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
        next.connections.map((c) => this.effective(c.config, c.authProfileId)),
      ),
    });
    await this.repository.save(next, previous, principal, action, id);
    this.state = next;
    for (const [key, value] of this.discoveries)
      if (value.serverId === id || value.expiresAt <= this.now()) this.discoveries.delete(key);
    return this.list(principal);
  }
  async save(input: unknown, principal: VerifiedPrincipal, existingId?: string) {
    this.admin(principal);
    const value = this.parse(inputSchema, input);
    this.version(value.revision);
    if (existingId && existingId !== value.serverId) throw invalid("连接标识不能修改。");
    const old = existingId ? this.entry(existingId) : undefined;
    if (!existingId && this.state.connections.some((c) => c.config.serverId === value.serverId))
      throw invalid("连接标识已存在。");
    if (!existingId && this.state.connections.length >= 50) throw invalid("最多配置 50 个连接。");
    const sameTarget =
      old?.config.endpoint === value.endpoint && old.authProfileId === value.authProfileId;
    const config = this.effective(
      {
        serverId: value.serverId,
        name: value.name,
        endpoint: value.endpoint,
        allowedHosts: [],
        enabled: sameTarget ? old.config.enabled : false,
        approvals: sameTarget ? old.config.approvals : [],
        authentication: "none",
        localDemoHttp: false,
      },
      value.authProfileId,
    );
    const next = structuredClone(this.state);
    next.connections = next.connections.filter((c) => c.config.serverId !== value.serverId);
    next.connections.push({ config, authProfileId: value.authProfileId });
    return this.commit(
      next,
      principal,
      old ? "mcp.connection.updated" : "mcp.connection.created",
      value.serverId,
    );
  }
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
    if (value.enabled && entry.config.approvals.length === 0)
      throw invalid("请先测试连接并批准工具。");
    entry.config.enabled = value.enabled;
    return this.commit(
      next,
      principal,
      value.enabled ? "mcp.connection.enabled" : "mcp.connection.disabled",
      id,
    );
  }
  async remove(id: string, input: unknown, principal: VerifiedPrincipal) {
    this.admin(principal);
    const value = this.parse(z.object({ revision: revisionSchema }).strict(), input);
    this.version(value.revision);
    this.entry(id);
    const next = structuredClone(this.state);
    next.connections = next.connections.filter((c) => c.config.serverId !== id);
    return this.commit(next, principal, "mcp.connection.removed", id);
  }
  async test(id: string, input: unknown, principal: VerifiedPrincipal): Promise<McpDiscoveryDto> {
    this.admin(principal);
    const value = this.parse(z.object({ revision: revisionSchema }).strict(), input);
    this.version(value.revision);
    const entry = this.entry(id);
    if (this.testing.has(id) || this.now() - (this.testedAt.get(id) ?? -Infinity) < 3000)
      throw new ServiceError("RATE_LIMITED", "请稍后再测试此连接。", 429);
    this.testing.add(id);
    this.testedAt.set(id, this.now());
    try {
      const config = this.effective({ ...entry.config, enabled: true }, entry.authProfileId);
      const configuration = readHttpMcpDeploymentConfig({
        ...this.environment,
        MCP_HTTP_SERVERS: JSON.stringify([config]),
      })!;
      const tools = await this.discover(configuration);
      this.version(value.revision);
      if (tools.length > 200 || new Set(tools.map((t) => t.name)).size !== tools.length)
        throw invalid("发现的工具数量或标识不合法。");
      for (const [key, cached] of this.discoveries)
        if (cached.serverId === id || cached.expiresAt <= this.now()) this.discoveries.delete(key);
      const discoveryId = randomUUID();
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
