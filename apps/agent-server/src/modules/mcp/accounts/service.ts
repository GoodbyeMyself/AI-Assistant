/** 平台账号与 current-user MCP 的绑定、加密票证、Run 钉扎与 credentialFor 供给。 */

import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { VerifiedPrincipal } from "@assistant/context";
import {
    connectApprovedHttpMcp,
    createRestrictedMcpFetch,
    validateHttpMcpEndpoint,
} from "@assistant/mcp-client-runtime";
import { z } from "zod";
import {
    HttpProfileIdentityProvider,
    httpProfileConfigSchema,
} from "../../identity/http-profile-identity.js";
import { isPlatformAccount } from "../../identity/accounts/service.js";
import type { PlatformAccountsConfig } from "../../identity/accounts/config.js";
import type { McpConnectionService } from "../connection-service.js";
import { ServiceError } from "../../../shared/errors.js";
import type { McpCredentialCipher } from "./crypto.js";

type Target = ReturnType<McpConnectionService["accountTargets"]>[number];
type Provider = PlatformAccountsConfig["mcpAccounts"][number];
export const providerSchema = z
    .object({
        identity: httpProfileConfigSchema,
        loginUrl: z.string().url().optional(),
        bindingHours: z.number().int().min(1).max(24).default(8),
    })
    .strict();
interface BindingRow {
    tenant_id: string;
    user_id: string;
    server_id: string;
    id: string;
    fingerprint: string;
    credential: string;
    expires_at: Date;
    status: "bound" | "expired";
}
const payloadSchema = z
    .object({
        token: z.string().min(1).max(8192),
        subjectId: z.string().min(1).max(200),
        tenantId: z.string().min(1).max(100),
        displayName: z.string().min(1).max(200),
        source: z.literal("host").optional(),
    })
    .strict();
const inputSchema = z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("session") }).strict(),
    z
        .object({
            mode: z.literal("token"),
            token: z
                .string()
                .trim()
                .regex(/^[A-Za-z0-9._-]{1,8192}$/),
        })
        .strict(),
]);

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** 用户尚未绑定或授权失效时的统一 403。 */
const required = () =>
    new ServiceError("MCP_AUTH_REQUIRED", "请在“我的 MCP 连接”中绑定或重新授权此业务账号。", 403);

/** AES-GCM AAD：绑定 tenant/user/server/bindingId/fingerprint，防止密文挪绑。 */
export const bindingScope = (
    row: Pick<BindingRow, "tenant_id" | "user_id" | "server_id" | "id" | "fingerprint">,
) => JSON.stringify([row.tenant_id, row.user_id, row.server_id, row.id, row.fingerprint]);

/** 平台主体维度的 MCP 绑定；业务角色不替代平台 identity。 */
export class McpAccountBindings {
    private readonly providers = new Map<
        string,
        { config: Provider; identity: HttpProfileIdentityProvider; targetFingerprint?: string }
    >();
    private readonly allowedLocalOrigins = new Set<string>();
    private readonly browserOrigins: string[];
    private readonly configuring = new Set<string>();
    private readonly legacyTarget?: { serverId: string; fingerprint: string };
    private fallbackServerId?: string;

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly pool: Pool,
        private readonly cipher: McpCredentialCipher,
        private readonly targets: () => Target[],
        config: PlatformAccountsConfig,
        private readonly probe: (target: Target, token: string) => Promise<void> = async (
            target,
            token,
        ) => {
            const connection = await connectApprovedHttpMcp(target.server, () =>
                Promise.resolve(token),
            );
            try {
                await connection.client.listTools();
            } finally {
                await connection.close();
            }
        },
        private readonly legacyProfile?: HttpProfileIdentityProvider["config"],
    ) {
        this.configuredTenantId = config.tenantId;
        this.browserOrigins = config.browserOrigins;
        for (const origin of config.mcpIdentityOrigins) this.allowedLocalOrigins.add(origin);
        const legacyTargets = targets().filter(
            (target) => target.server.authentication === "current-user",
        );
        if (legacyProfile && legacyTargets.length === 1)
            this.legacyTarget = {
                serverId: legacyTargets[0]!.server.serverId,
                fingerprint: legacyTargets[0]!.fingerprint,
            };
        for (const provider of config.mcpAccounts)
            if (provider.identity.localHttp)
                this.allowedLocalOrigins.add(provider.identity.allowedOrigin);
        if (legacyProfile?.localHttp) this.allowedLocalOrigins.add(legacyProfile.allowedOrigin);
        for (const provider of config.mcpAccounts) this.setProvider(provider);
        // Preserve the existing single-target legacy approval, pinned to its exact connection.
        if (this.legacyTarget && legacyProfile && !this.providers.has(this.legacyTarget.serverId)) {
            this.fallbackServerId = this.legacyTarget.serverId;
            this.setProvider(
                {
                    serverId: this.legacyTarget.serverId,
                    ...providerSchema.parse({ identity: legacyProfile, bindingHours: 8 }),
                },
                this.legacyTarget.fingerprint,
            );
        }
    }

    /** 按 server 目标指纹匹配已配置的业务身份 HttpProfile 提供者。 */
    private provider(target: Target) {
        const value = this.providers.get(target.server.serverId);
        return value && (!value.targetFingerprint || value.targetFingerprint === target.fingerprint)
            ? value
            : undefined;
    }

    /** 判断管理员配置的 identity 是否与遗留单 MCP 宿主 profile 同源。 */
    private sameHostProvider(provider: Provider) {
        if (!this.legacyProfile) return false;

        /** 比较 identity 时忽略 browserOrigins 差异。 */
        const normalize = (identity: Provider["identity"]) =>
            httpProfileConfigSchema.parse({ ...identity, browserOrigins: [] });
        return hash(normalize(provider.identity)) === hash(normalize(this.legacyProfile));
    }

    /** 可信宿主登录成功后，以当前业务身份更新本人匹配目标的授权。 */
    async prepareHostGrants(business: VerifiedPrincipal, readCredential: () => Promise<string>) {
        const candidates = this.targets().filter((target) => {
            const provider = this.provider(target);
            return (
                target.server.enabled &&
                target.server.authentication === "current-user" &&
                provider &&
                this.sameHostProvider(provider.config)
            );
        });
        const grants: {
            target: Target;
            fingerprint: string;
            hours: number;
            payload: z.infer<typeof payloadSchema>;
        }[] = [];
        if (candidates.length) {
            const token = await readCredential();
            for (const target of candidates) {
                const provider = this.provider(target)!;
                const verified = await provider.identity.authenticate(`Bearer ${token}`);
                if (verified.id !== business.id || verified.tenantId !== business.tenantId)
                    throw required();
                grants.push({
                    target,
                    fingerprint: this.fingerprint(target),
                    hours: provider.config.bindingHours,
                    payload: payloadSchema.parse({
                        token,
                        subjectId: business.id,
                        tenantId: business.tenantId,
                        displayName: verified.displayName,
                        source: "host",
                    }),
                });
            }
        }
        return async (client: PoolClient, accountId: string) => {
            // The caller holds the account lock; revoke/disconnect uses the same per-target epoch lock.
            for (const grant of grants) {
                const currentTarget = this.target(grant.target.server.serverId);
                if (
                    !currentTarget.server.enabled ||
                    this.fingerprint(currentTarget) !== grant.fingerprint
                )
                    throw required();
                const row = {
                    tenant_id: this.configuredTenantId,
                    user_id: accountId,
                    server_id: grant.target.server.serverId,
                    id: randomUUID(),
                    fingerprint: grant.fingerprint,
                };
                await client.query(
                    "INSERT INTO assistant.mcp_binding_epochs(tenant_id,user_id,server_id,version) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,user_id,server_id) DO UPDATE SET version=EXCLUDED.version",
                    [row.tenant_id, row.user_id, row.server_id, randomUUID()],
                );
                await client.query<BindingRow>(
                    "SELECT * FROM assistant.mcp_user_bindings WHERE tenant_id=$1 AND user_id=$2 AND server_id=$3 FOR UPDATE",
                    [row.tenant_id, row.user_id, row.server_id],
                );
                // 可信宿主身份优先于此前手动票证；仅更新当前账号与已重验的匹配目标。
                // 新绑定标识使旧 Run 无法静默沿用已替换的业务身份。
                await client.query(
                    "INSERT INTO assistant.mcp_user_bindings(tenant_id,user_id,server_id,id,fingerprint,credential,expires_at,status) VALUES($1,$2,$3,$4,$5,$6,NOW()+$7*INTERVAL '1 hour','bound') ON CONFLICT(tenant_id,user_id,server_id) DO UPDATE SET id=EXCLUDED.id,fingerprint=EXCLUDED.fingerprint,credential=EXCLUDED.credential,expires_at=EXCLUDED.expires_at,status='bound'",
                    [
                        row.tenant_id,
                        row.user_id,
                        row.server_id,
                        row.id,
                        row.fingerprint,
                        this.cipher.encrypt(bindingScope(row), JSON.stringify(grant.payload)),
                        grant.hours,
                    ],
                );
                await client.query(
                    "INSERT INTO assistant.mcp_binding_audit(id,tenant_id,user_id,server_id,action) VALUES($1,$2,$3,$4,'host-bind')",
                    [randomUUID(), row.tenant_id, row.user_id, row.server_id],
                );
            }
        };
    }

    /** 账号删除或禁用时撤销 source=host 的 MCP 绑定并 bump epoch。 */
    async revokeHostGrants(client: PoolClient, accountId: string) {
        const rows = await client.query<BindingRow>(
            "SELECT * FROM assistant.mcp_user_bindings WHERE user_id=$1",
            [accountId],
        );
        for (const row of rows.rows) {
            if (this.read(row).source !== "host") continue;
            await client.query(
                "INSERT INTO assistant.mcp_binding_epochs(tenant_id,user_id,server_id,version) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,user_id,server_id) DO UPDATE SET version=EXCLUDED.version",
                [row.tenant_id, row.user_id, row.server_id, randomUUID()],
            );
            await client.query(
                "DELETE FROM assistant.mcp_user_bindings WHERE tenant_id=$1 AND user_id=$2 AND server_id=$3 AND id=$4",
                [row.tenant_id, row.user_id, row.server_id, row.id],
            );
            await client.query(
                "INSERT INTO assistant.mcp_binding_audit(id,tenant_id,user_id,server_id,action) VALUES($1,$2,$3,$4,'host-unlink')",
                [randomUUID(), row.tenant_id, row.user_id, row.server_id],
            );
        }
    }
    private readonly configuredTenantId: string;

    /** 设置供应商。 */
    private setProvider(config: Provider, targetFingerprint?: string) {
        const identityUrl = new URL(config.identity.endpoint);
        if (config.identity.localHttp && !this.allowedLocalOrigins.has(identityUrl.origin))
            throw new ServiceError(
                "INVALID_INPUT",
                "此业务身份接口不是部署批准的本地私网来源。",
                400,
            );
        const endpoint = {
            serverId: config.serverId,
            endpoint: config.identity.endpoint,
            allowedHosts: [identityUrl.host],
            localDemoHttp: config.identity.localHttp,
        };
        validateHttpMcpEndpoint(endpoint);
        if (config.loginUrl) {
            const url = new URL(config.loginUrl);
            if (
                url.username ||
                url.password ||
                url.search ||
                url.hash ||
                (url.protocol !== "https:" &&
                    !(
                        config.identity.localHttp &&
                        url.protocol === "http:" &&
                        ["localhost", "127.0.0.1"].includes(url.hostname)
                    ))
            )
                throw new ServiceError(
                    "INVALID_INPUT",
                    "业务登录地址必须是批准的 HTTPS 或本机登录地址。",
                    400,
                );
        }
        const identity = new HttpProfileIdentityProvider(
            { ...config.identity, browserOrigins: this.browserOrigins },
            createRestrictedMcpFetch(endpoint),
        );
        this.providers.set(config.serverId, {
            config,
            identity,
            ...(targetFingerprint ? { targetFingerprint } : {}),
        });
    }

    /** 创建绑定相关表、加载持久化 provider，并校验已有密文可解密。 */
    async setup() {
        await this.pool.query(`CREATE TABLE IF NOT EXISTS assistant.mcp_user_bindings (
      tenant_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES assistant.platform_accounts(id), server_id TEXT NOT NULL,
      id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL, credential TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('bound','expired')), PRIMARY KEY(tenant_id,user_id,server_id));
      CREATE TABLE IF NOT EXISTS assistant.mcp_binding_epochs (
        tenant_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES assistant.platform_accounts(id), server_id TEXT NOT NULL, version TEXT NOT NULL,
        PRIMARY KEY(tenant_id,user_id,server_id));
      CREATE TABLE IF NOT EXISTS assistant.mcp_binding_runs (
        run_id TEXT NOT NULL, server_id TEXT NOT NULL, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, binding_id TEXT NOT NULL,
        PRIMARY KEY(run_id,server_id));
      CREATE TABLE IF NOT EXISTS assistant.mcp_account_providers (
        server_id TEXT PRIMARY KEY, target_fingerprint TEXT NOT NULL, record JSONB NOT NULL);
      CREATE TABLE IF NOT EXISTS assistant.mcp_binding_audit (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, server_id TEXT NOT NULL, action TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());`);
        // Remember the original single-target approval so adding a second MCP and restarting
        // cannot accidentally move the fallback to another server or lose the original mapping.
        if (this.legacyTarget) {
            const fallback = this.providers.get(this.legacyTarget.serverId);
            if (fallback?.targetFingerprint === this.legacyTarget.fingerprint) {
                const { serverId, ...record } = fallback.config;
                await this.pool.query(
                    "INSERT INTO assistant.mcp_account_providers(server_id,target_fingerprint,record) SELECT $1,$2,$3 WHERE NOT EXISTS (SELECT 1 FROM assistant.mcp_account_providers) ON CONFLICT(server_id) DO NOTHING",
                    [serverId, fallback.targetFingerprint, JSON.stringify(record)],
                );
            }
        }
        const providers = await this.pool.query<{
            server_id: string;
            target_fingerprint: string;
            record: unknown;
        }>("SELECT * FROM assistant.mcp_account_providers");
        if (
            this.fallbackServerId &&
            !providers.rows.some((row) => row.server_id === this.fallbackServerId)
        )
            this.providers.delete(this.fallbackServerId);
        for (const row of providers.rows) {
            if (
                !this.targets().some(
                    (target) =>
                        target.server.serverId === row.server_id &&
                        target.fingerprint === row.target_fingerprint,
                )
            ) {
                if (row.server_id === this.fallbackServerId) this.providers.delete(row.server_id);
                continue;
            }
            const parsed = providerSchema.parse(row.record);
            this.setProvider({ ...parsed, serverId: row.server_id }, row.target_fingerprint);
        }
        const rows = await this.pool.query<BindingRow>("SELECT * FROM assistant.mcp_user_bindings");
        // A wrong platform master key fails startup instead of silently erasing grants.
        for (const row of rows.rows) this.read(row);
    }

    /** 按 serverId 解析当前 registry 中的连接目标。 */
    private target(serverId: string) {
        const target = this.targets().find((t) => t.server.serverId === serverId);
        if (!target) throw new ServiceError("NOT_FOUND", "MCP 连接不存在。", 404);
        return target;
    }

    /** 绑定有效性指纹：连接目标指纹 + 当前 provider 配置摘要。 */
    private fingerprint(target: Target) {
        return hash([target.fingerprint, this.provider(target)?.config]);
    }

    /** 读取当前状态。 */
    private read(row: BindingRow) {
        return payloadSchema.parse(
            JSON.parse(this.cipher.decrypt(bindingScope(row), row.credential)) as unknown,
        );
    }

    /** 要求 principal 为有效平台账号会话（非 embed 匿名主体）。 */
    private async owner(principal: VerifiedPrincipal) {
        if (!isPlatformAccount(principal)) throw required();
        const session = principal.authorizationRef.slice("platform-account:".length);
        const result = await this.pool.query(
            "SELECT 1 FROM assistant.platform_account_sessions s JOIN assistant.platform_accounts a ON a.id=s.account_id WHERE s.digest=$1 AND a.id=$2 AND NOT a.disabled AND s.expires_at>NOW()",
            [session, principal.id],
        );
        if (!result.rowCount)
            throw new ServiceError("UNAUTHENTICATED", "平台登录已失效，请重新登录。", 401);
    }

    /** 读取当前平台账号的全部 MCP 绑定行。 */
    private async rows(principal: VerifiedPrincipal) {
        return (
            await this.pool.query<BindingRow>(
                "SELECT * FROM assistant.mcp_user_bindings WHERE tenant_id=$1 AND user_id=$2",
                [principal.tenantId, principal.id],
            )
        ).rows;
    }

    /** 校验平台管理员权限，不满足时拒绝访问。 */
    private admin(principal: VerifiedPrincipal) {
        if (!principal.permissionScopes.includes("platform:admin"))
            throw new ServiceError("FORBIDDEN", "需要平台管理员权限。", 403);
    }

    /** 管理员查看某连接的 HttpProfile 认证配置（含 legacy 回退）。 */
    async providerSettings(serverId: string, principal: VerifiedPrincipal) {
        await this.owner(principal);
        this.admin(principal);
        const target = this.target(serverId);
        const provider = this.provider(target);
        return {
            configured: Boolean(provider),
            settings: provider
                ? {
                      identity: provider.config.identity,
                      loginUrl: provider.config.loginUrl,
                      bindingHours: provider.config.bindingHours,
                  }
                : this.legacyProfile
                  ? { identity: this.legacyProfile, bindingHours: 8 }
                  : null,
        };
    }

    /** 管理员保存 current-user 连接的业务 identity 映射（事务 + 审计）。 */
    async configure(serverId: string, input: unknown, principal: VerifiedPrincipal) {
        await this.owner(principal);
        this.admin(principal);
        if (this.configuring.has(serverId))
            throw new ServiceError("CONFLICT", "此连接的认证配置正在保存，请稍后重试。", 409);
        this.configuring.add(serverId);
        try {
            const target = this.target(serverId);
            if (target.server.authentication !== "current-user")
                throw new ServiceError("INVALID_INPUT", "此连接不使用个人业务身份。", 400);
            const parsed = providerSchema.safeParse(input);
            if (!parsed.success)
                throw new ServiceError(
                    "INVALID_INPUT",
                    "业务认证配置不合法，请检查地址和身份字段映射。",
                    400,
                );
            // Construct and validate before persisting; no upstream request or user credential is sent.
            const previous = this.providers.get(serverId);
            try {
                this.setProvider({ ...parsed.data, serverId }, target.fingerprint);
            } catch (error) {
                if (previous) this.providers.set(serverId, previous);
                else this.providers.delete(serverId);
                throw error;
            }
            const candidate = this.providers.get(serverId)!;
            if (previous) this.providers.set(serverId, previous);
            else this.providers.delete(serverId);
            const client = await this.pool.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    "INSERT INTO assistant.mcp_account_providers(server_id,target_fingerprint,record) VALUES($1,$2,$3) ON CONFLICT(server_id) DO UPDATE SET target_fingerprint=EXCLUDED.target_fingerprint,record=EXCLUDED.record",
                    [serverId, target.fingerprint, JSON.stringify(parsed.data)],
                );
                await client.query(
                    "INSERT INTO assistant.mcp_binding_audit(id,tenant_id,user_id,server_id,action) VALUES($1,$2,$3,$4,'provider-update')",
                    [randomUUID(), principal.tenantId, principal.id, serverId],
                );
                await client.query("COMMIT");
                this.providers.set(serverId, candidate);
            } catch (error) {
                await client.query("ROLLBACK");
                throw error;
            } finally {
                client.release();
            }
            return { ok: true };
        } finally {
            this.configuring.delete(serverId);
        }
    }

    /** 列出当前状态。 */
    async list(principal: VerifiedPrincipal) {
        await this.owner(principal);
        const rows = await this.rows(principal);
        const targets = this.targets();
        const items = targets.map((target) => {
            const row = rows.find((r) => r.server_id === target.server.serverId);
            const provider = this.provider(target);
            const valid =
                row &&
                row.status === "bound" &&
                row.fingerprint === this.fingerprint(target) &&
                row.expires_at.getTime() > Date.now();
            const payload = valid ? this.read(row) : undefined;
            const hostGrant =
                row &&
                row.fingerprint === this.fingerprint(target) &&
                this.read(row).source === "host";
            return {
                serverId: target.server.serverId,
                name: target.server.name ?? target.server.serverId,
                enabled: target.server.enabled,
                authentication: target.server.authentication,
                canBind: Boolean(provider) && target.server.authentication === "current-user",
                ...(hostGrant ? { authorizationSource: "host" as const } : {}),
                ...(provider?.config.loginUrl ? { loginUrl: provider.config.loginUrl } : {}),
                status: !target.server.enabled
                    ? "disabled"
                    : target.server.authentication === "none" ||
                        target.server.authentication === "bearer"
                      ? "service"
                      : !provider
                        ? "configuration-required"
                        : row && row.fingerprint !== this.fingerprint(target)
                          ? "reauthorize"
                          : valid
                            ? "bound"
                            : row
                              ? "expired"
                              : "unbound",
                ...(payload && row
                    ? {
                          accountName: payload.displayName,
                          expiresAt: row.expires_at.toISOString(),
                      }
                    : {}),
                hasBinding: Boolean(row),
            };
        });
        for (const row of rows)
            if (!targets.some((target) => target.server.serverId === row.server_id))
                items.push({
                    serverId: row.server_id,
                    name: row.server_id,
                    enabled: false,
                    authentication: "current-user",
                    canBind: false,
                    status: "removed",
                    hasBinding: true,
                });
        return { items };
    }

    /** 用户通过业务 session 或 token 绑定 MCP，探测通过后加密存票证。 */
    async bind(serverId: string, input: unknown, principal: VerifiedPrincipal, request: Request) {
        await this.owner(principal);
        const parsed = inputSchema.safeParse(input);
        if (!parsed.success)
            throw new ServiceError(
                "INVALID_INPUT",
                "请选择业务登录态或有效访问令牌，不要填写密码。",
                400,
            );
        const target = this.target(serverId);
        const fingerprint = this.fingerprint(target);
        const provider = this.provider(target);
        // 管理员可先绑定本人票证再发现审批，但停用目标仍不能进入普通 Run。
        if (
            (!target.server.enabled && !principal.permissionScopes.includes("platform:admin")) ||
            target.server.authentication !== "current-user" ||
            !provider
        )
            throw new ServiceError(
                "MCP_BINDING_UNAVAILABLE",
                "管理员尚未配置此连接的业务身份验证方式。",
                409,
            );
        const throttle = await this.pool.query<{ attempts: number }>(
            `INSERT INTO assistant.platform_login_attempts AS entry(key,attempts,expires_at) VALUES($1,1,NOW()+INTERVAL '1 minute')
      ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN entry.expires_at<=NOW() THEN 1 ELSE entry.attempts+1 END, expires_at=CASE WHEN entry.expires_at<=NOW() THEN NOW()+INTERVAL '1 minute' ELSE entry.expires_at END RETURNING attempts`,
            [`binding:${hash([principal.tenantId, principal.id])}`],
        );
        if ((throttle.rows[0]?.attempts ?? 6) > 5)
            throw new ServiceError("RATE_LIMITED", "绑定尝试过多，请稍后重试。", 429);
        const operationId = randomUUID();
        await this.pool.query(
            "INSERT INTO assistant.mcp_binding_epochs(tenant_id,user_id,server_id,version) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,user_id,server_id) DO UPDATE SET version=EXCLUDED.version",
            [principal.tenantId, principal.id, serverId, operationId],
        );
        let business: VerifiedPrincipal;
        let token: string;
        try {
            business = await provider.identity.authenticate(
                parsed.data.mode === "token" ? `Bearer ${parsed.data.token}` : null,
                request,
            );
            token =
                parsed.data.mode === "token"
                    ? parsed.data.token
                    : await provider.identity.credentialFor({
                          principalId: business.id,
                          tenantId: business.tenantId,
                          authorizationRef: business.authorizationRef,
                      });
            await this.probe(target, token);
        } catch {
            throw new ServiceError(
                "MCP_AUTH_REQUIRED",
                "无法验证业务登录态或连接 MCP，请登录对应系统后重试，或使用有效访问令牌。",
                403,
            );
        }
        await this.owner(principal);
        if (this.fingerprint(this.target(serverId)) !== fingerprint) throw required();
        const row = {
            tenant_id: principal.tenantId,
            user_id: principal.id,
            server_id: serverId,
            id: randomUUID(),
            fingerprint,
        };
        const payload = payloadSchema.parse({
            token,
            subjectId: business.id,
            tenantId: business.tenantId,
            displayName: business.displayName,
        });
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            const epoch = await client.query<{ version: string }>(
                "SELECT version FROM assistant.mcp_binding_epochs WHERE tenant_id=$1 AND user_id=$2 AND server_id=$3 FOR UPDATE",
                [principal.tenantId, principal.id, serverId],
            );
            if (epoch.rows[0]?.version !== operationId)
                throw new ServiceError(
                    "MCP_BINDING_CHANGED",
                    "绑定操作已被取消或替换，请重新操作。",
                    409,
                );
            await client.query(
                "INSERT INTO assistant.mcp_user_bindings(tenant_id,user_id,server_id,id,fingerprint,credential,expires_at,status) VALUES($1,$2,$3,$4,$5,$6,NOW()+$7*INTERVAL '1 hour','bound') ON CONFLICT(tenant_id,user_id,server_id) DO UPDATE SET id=EXCLUDED.id,fingerprint=EXCLUDED.fingerprint,credential=EXCLUDED.credential,expires_at=EXCLUDED.expires_at,status='bound'",
                [
                    row.tenant_id,
                    row.user_id,
                    row.server_id,
                    row.id,
                    row.fingerprint,
                    this.cipher.encrypt(bindingScope(row), JSON.stringify(payload)),
                    provider.config.bindingHours,
                ],
            );
            await client.query(
                "INSERT INTO assistant.mcp_binding_audit(id,tenant_id,user_id,server_id,action) VALUES($1,$2,$3,$4,'bind')",
                [randomUUID(), principal.tenantId, principal.id, serverId],
            );
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
        return { ok: true };
    }

    /** 平台账号删除流程中撤销该 userId 下全部 MCP 绑定。 */
    async revokeForAccount(client: PoolClient, userId: string) {
        await client.query("UPDATE assistant.mcp_binding_epochs SET version=$2 WHERE user_id=$1", [
            userId,
            randomUUID(),
        ]);
        const removed = await client.query<{ tenant_id: string; server_id: string }>(
            "DELETE FROM assistant.mcp_user_bindings WHERE user_id=$1 RETURNING tenant_id,server_id",
            [userId],
        );
        for (const row of removed.rows)
            await client.query(
                "INSERT INTO assistant.mcp_binding_audit(id,tenant_id,user_id,server_id,action) VALUES($1,$2,$3,$4,'account-revoke')",
                [randomUUID(), row.tenant_id, userId, row.server_id],
            );
    }

    /** 断开当前状态。 */
    async disconnect(serverId: string, principal: VerifiedPrincipal) {
        await this.owner(principal);
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            await client.query(
                "INSERT INTO assistant.mcp_binding_epochs(tenant_id,user_id,server_id,version) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,user_id,server_id) DO UPDATE SET version=EXCLUDED.version",
                [principal.tenantId, principal.id, serverId, randomUUID()],
            );
            await client.query(
                "DELETE FROM assistant.mcp_user_bindings WHERE tenant_id=$1 AND user_id=$2 AND server_id=$3",
                [principal.tenantId, principal.id, serverId],
            );
            await client.query(
                "INSERT INTO assistant.mcp_binding_audit(id,tenant_id,user_id,server_id,action) VALUES($1,$2,$3,$4,'disconnect')",
                [randomUUID(), principal.tenantId, principal.id, serverId],
            );
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
        return { ok: true };
    }

    /** Run 开始前钉扎当前有效 binding_id，供 credentialFor 与 Run 生命周期对齐。 */
    async forRun(principal: VerifiedPrincipal, runId: string) {
        await this.owner(principal);
        const rows = await this.rows(principal);
        const ids: string[] = [];
        const versions: string[] = [];
        await Promise.allSettled(
            this.targets().map(async (target) => {
                if (!target.server.enabled) return;
                if (
                    target.server.authentication === "none" ||
                    target.server.authentication === "bearer"
                ) {
                    ids.push(target.server.serverId);
                    return;
                }
                const row = rows.find((r) => r.server_id === target.server.serverId);
                if (
                    target.server.authentication !== "current-user" ||
                    !row ||
                    row.status !== "bound" ||
                    row.fingerprint !== this.fingerprint(target) ||
                    row.expires_at.getTime() <= Date.now()
                )
                    return;
                const verified = await this.verified(principal, row.server_id);
                if (verified.bindingId !== row.id) return;
                await this.pool.query(
                    "INSERT INTO assistant.mcp_binding_runs(run_id,server_id,tenant_id,user_id,binding_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(run_id,server_id) DO NOTHING",
                    [runId, row.server_id, principal.tenantId, principal.id, row.id],
                );
                ids.push(row.server_id);
                versions.push(row.id);
            }),
        );
        return { serverIds: ids, version: hash(versions.sort()) };
    }

    /** 遗留单 MCP 场景：同源 issuer 时复用宿主传入的业务 Token。 */
    async legacyCredentialFor(serverId: string, read: () => Promise<string>) {
        const target = this.target(serverId);
        const provider = this.provider(target);
        const profile = this.legacyProfile;
        const sameIssuer = profile && provider && this.sameHostProvider(provider.config);
        if (!target.server.enabled || !sameIssuer)
            throw new ServiceError(
                "MCP_AUTH_REQUIRED",
                "此业务身份未授权访问该 MCP，请在独立平台中绑定对应账号。",
                403,
            );
        return read();
    }

    /** 管理发现仅使用当前管理员本人票证，允许审核尚未启用的目标。 */
    async discoveryCredentialFor(principal: VerifiedPrincipal, serverId: string) {
        this.admin(principal);
        const result = await this.verified(principal, serverId, undefined, true);
        return result.payload.token;
    }

    /** MCP 运行时按 Run 上下文取出已验证的业务 Bearer（含 Run 钉扎校验）。 */
    async credentialFor(context: {
        principalId: string;
        tenantId: string;
        authorizationRef?: string | undefined;
        serverId: string;
        runId?: string | undefined;
    }) {
        const principal: VerifiedPrincipal = {
            id: context.principalId,
            tenantId: context.tenantId,
            displayName: "",
            authorizationRef: context.authorizationRef ?? "",
            permissionScopes: [],
            authorizedObjectIds: [],
        };
        const result = await this.verified(principal, context.serverId, context.runId);
        return result.payload.token;
    }

    /** 校验绑定未过期、指纹匹配，并重新向 IdP 验票；失败则标记 expired。 */
    private async verified(
        principal: VerifiedPrincipal,
        serverId: string,
        runId?: string,
        allowDisabledDiscovery = false,
    ) {
        await this.owner(principal);
        // 仅管理审核可豁免启用状态，不能携带 Run 或从普通凭据入口开启豁免。
        if (allowDisabledDiscovery) {
            this.admin(principal);
            if (runId) throw required();
        }
        const target = this.target(serverId);
        const provider = this.provider(target);
        const row = (
            await this.pool.query<BindingRow>(
                "SELECT * FROM assistant.mcp_user_bindings WHERE tenant_id=$1 AND user_id=$2 AND server_id=$3",
                [principal.tenantId, principal.id, serverId],
            )
        ).rows[0];
        if (
            (!target.server.enabled && !allowDisabledDiscovery) ||
            target.server.authentication !== "current-user" ||
            !provider ||
            !row ||
            row.status !== "bound" ||
            row.fingerprint !== this.fingerprint(target) ||
            row.expires_at.getTime() <= Date.now()
        )
            throw required();
        if (runId) {
            const pin = await this.pool.query(
                "SELECT 1 FROM assistant.mcp_binding_runs WHERE run_id=$1 AND server_id=$2 AND tenant_id=$3 AND user_id=$4 AND binding_id=$5",
                [runId, serverId, principal.tenantId, principal.id, row.id],
            );
            if (!pin.rowCount)
                throw new ServiceError(
                    "MCP_BINDING_CHANGED",
                    "业务授权已变化，请重新发起运行并确认。",
                    409,
                );
        }
        const payload = this.read(row);
        let business: VerifiedPrincipal;
        try {
            business = await provider.identity.authenticate(`Bearer ${payload.token}`);
            if (business.id !== payload.subjectId || business.tenantId !== payload.tenantId)
                throw required();
        } catch {
            await this.pool.query(
                "UPDATE assistant.mcp_user_bindings SET status='expired' WHERE tenant_id=$1 AND user_id=$2 AND server_id=$3 AND id=$4",
                [principal.tenantId, principal.id, serverId, row.id],
            );
            throw required();
        }
        const current = await this.pool.query(
            "SELECT 1 FROM assistant.mcp_user_bindings WHERE tenant_id=$1 AND user_id=$2 AND server_id=$3 AND id=$4 AND status='bound' AND expires_at>NOW()",
            [principal.tenantId, principal.id, serverId, row.id],
        );
        const currentTarget = this.target(serverId);
        if (
            !current.rowCount ||
            (!currentTarget.server.enabled && !allowDisabledDiscovery) ||
            this.fingerprint(currentTarget) !== row.fingerprint
        )
            throw required();
        return { business, payload, bindingId: row.id };
    }

    /** 脱敏审计 API：要求平台管理员且绑定业务账号具备业务侧审计权限。 */
    async auditCredentialFor(principal: VerifiedPrincipal, serverId: string) {
        this.admin(principal);
        const { business, payload } = await this.verified(principal, serverId);
        if (!business.permissionScopes.includes("platform:admin"))
            throw new ServiceError("FORBIDDEN", "绑定的业务账号没有此系统的管理员审计权限。", 403);
        return payload.token;
    }
}
