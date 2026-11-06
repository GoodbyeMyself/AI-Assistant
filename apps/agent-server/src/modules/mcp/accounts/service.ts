/** 平台账号与 current-user MCP 的绑定、加密票证、Run 钉扎与 credentialFor 供给。 */

import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { VerifiedPrincipal } from "@assistant/context";
import { z } from "zod";
import { isPlatformAccount } from "../../identity/accounts/service.js";
import type { PlatformAccountsConfig } from "../../identity/accounts/config.js";
import type { McpConnectionService } from "../connection-service.js";
import { ServiceError } from "../../../shared/errors.js";
import type { McpCredentialCipher } from "./crypto.js";
import { BusinessCredentials } from "./business-credentials.js";

type Target = ReturnType<McpConnectionService["accountTargets"]>[number];
/** 手动票证只接受粘贴的 Token；不读取跨域登录 Cookie。 */
const inputSchema = z
    .object({
        mode: z.literal("token"),
        token: z
            .string()
            .trim()
            .regex(/^[A-Za-z0-9._-]{1,8192}$/),
    })
    .strict();

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** 用户尚未绑定或授权失效时的统一 403。 */
const required = () =>
    new ServiceError(
        "MCP_AUTH_REQUIRED",
        "请先保存本人的业务票证，或由宿主重新接续业务身份。",
        403,
    );

/** 平台主体维度的 MCP 绑定；业务角色不替代平台 identity。 */
export class McpAccountBindings {
    private readonly credentials: BusinessCredentials;

    /** 接收平台凭据保留策略和明确的宿主来源目标。 */
    constructor(
        private readonly pool: Pool,
        cipher: McpCredentialCipher,
        private readonly targets: () => Target[],
        private readonly config: PlatformAccountsConfig,
    ) {
        this.credentials = new BusinessCredentials(pool, cipher);
    }

    /** 可信宿主登录成功后，按明确 issuerRef→serverId 关联写入本人 v2 凭据。
     *
     * 只写入当前账号明确关联的目标，不推断业务角色或其他产品的凭据。
     */
    async prepareHostGrants(
        business: VerifiedPrincipal,
        readCredential: () => Promise<string>,
        issuerRef: string,
    ) {
        // business 已由可信宿主入口验证；此处只按部署声明关联目标，不再二次内省。
        if (!business.id || !business.tenantId) throw required();
        const candidates = this.targets().filter(
            (target) =>
                target.server.enabled &&
                target.server.authentication === "current-user" &&
                this.config.hostGrantTargets.some(
                    (mapping) =>
                        mapping.serverId === target.server.serverId &&
                        mapping.issuerRef === issuerRef,
                ),
        );
        const token = candidates.length ? await readCredential() : undefined;
        if (token !== undefined && !inputSchema.safeParse({ mode: "token", token }).success)
            throw required();
        return async (client: PoolClient, accountId: string) => {
            for (const target of candidates) {
                const currentTarget = this.target(target.server.serverId);
                // 校验到落库之间目标变化则拒绝，不能将旧目标的 Token 保存给新地址。
                if (
                    !token ||
                    !currentTarget.server.enabled ||
                    currentTarget.server.authentication !== "current-user" ||
                    currentTarget.fingerprint !== target.fingerprint
                )
                    throw required();
                await this.credentials.save(
                    {
                        tenantId: this.config.tenantId,
                        userId: accountId,
                        serverId: target.server.serverId,
                        fingerprint: currentTarget.fingerprint,
                        token,
                        source: "host",
                        issuerRef,
                        hours: this.config.businessCredentialHours,
                    },
                    client,
                );
                await client.query(
                    "INSERT INTO assistant.mcp_binding_audit(id,tenant_id,user_id,server_id,action) VALUES($1,$2,$3,$4,'host-bind')",
                    [randomUUID(), this.config.tenantId, accountId, target.server.serverId],
                );
            }
        };
    }

    /** 账号删除或禁用时撤销来源为宿主的凭据。 */
    async revokeHostGrants(client: PoolClient, accountId: string) {
        const removed = await this.credentials.revokeHost(client, accountId);
        for (const row of removed)
            await client.query(
                "INSERT INTO assistant.mcp_binding_audit(id,tenant_id,user_id,server_id,action) VALUES($1,$2,$3,$4,'host-unlink')",
                [randomUUID(), row.tenant_id, accountId, row.server_id],
            );
    }

    /** 建立 v2 凭据与平台 Run/访问审计表。 */
    async setup() {
        await this.credentials.setup();
        await this.pool.query(
            "CREATE TABLE IF NOT EXISTS assistant.mcp_binding_runs (run_id TEXT NOT NULL, server_id TEXT NOT NULL, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, binding_id TEXT NOT NULL, PRIMARY KEY(run_id,server_id)); CREATE TABLE IF NOT EXISTS assistant.mcp_binding_audit (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, server_id TEXT NOT NULL, action TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());",
        );
    }

    /** 按 serverId 解析当前 registry 中的连接目标。 */
    private target(serverId: string) {
        const target = this.targets().find((t) => t.server.serverId === serverId);
        if (!target) throw new ServiceError("NOT_FOUND", "MCP 连接不存在。", 404);
        return target;
    }

    /** 要求 principal 为有效平台账号会话（非 embed 匿名主体）。 */
    private async owner(principal: VerifiedPrincipal) {
        if (!isPlatformAccount(principal) || principal.tenantId !== this.config.tenantId)
            throw required();
        const session = principal.authorizationRef.slice("platform-account:".length);
        const result = await this.pool.query(
            "SELECT 1 FROM assistant.platform_account_sessions s JOIN assistant.platform_accounts a ON a.id=s.account_id WHERE s.digest=$1 AND a.id=$2 AND NOT a.disabled AND s.expires_at>NOW()",
            [session, principal.id],
        );
        if (!result.rowCount)
            throw new ServiceError("UNAUTHENTICATED", "平台登录已失效，请重新登录。", 401);
    }

    /** 列出本人业务票证状态；只读平台侧记录，不探测业务系统。 */
    async list(principal: VerifiedPrincipal) {
        await this.owner(principal);
        const rows = await this.credentials.list(principal.tenantId, principal.id);
        const targets = this.targets();
        const items = targets.map((target) => {
            const row = rows.find((entry) => entry.server_id === target.server.serverId);
            const matches = row?.target_fingerprint === target.fingerprint;
            const unexpired = Boolean(row && row.expires_at.getTime() > Date.now());
            const valid = Boolean(row && row.status === "saved" && matches && unexpired);

            return {
                serverId: target.server.serverId,
                name: target.server.name ?? target.server.serverId,
                enabled: target.server.enabled,
                authentication: target.server.authentication,
                canBind: target.server.enabled && target.server.authentication === "current-user",
                ...(valid && row?.source === "host"
                    ? { authorizationSource: "host" as const }
                    : {}),
                status: !target.server.enabled
                    ? "disabled"
                    : target.server.authentication === "none" ||
                        target.server.authentication === "bearer"
                      ? "service"
                      : valid
                        ? "saved"
                        : row?.status === "revoked"
                          ? "revoked"
                          : row && !matches
                            ? "reauthorize"
                            : row && !unexpired
                              ? "expired"
                              : "unbound",
                ...(valid && row ? { expiresAt: row.expires_at.toISOString() } : {}),
                hasBinding: Boolean(row && row.status !== "revoked"),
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

    /** 保存本人业务票证：只校验平台侧属性，不探测业务身份或 MCP。 */
    async bind(serverId: string, input: unknown, principal: VerifiedPrincipal) {
        await this.owner(principal);
        const parsed = inputSchema.safeParse(input);
        if (!parsed.success)
            throw new ServiceError(
                "INVALID_INPUT",
                "请填写有效的业务访问令牌，不要填写密码。",
                400,
            );
        const target = this.target(serverId);
        // 业务身份只用于调用已批准工具：停用连接与非 current-user 连接都没有可保存的票证。
        if (!target.server.enabled || target.server.authentication !== "current-user")
            throw new ServiceError(
                "MCP_BINDING_UNAVAILABLE",
                "此连接当前不接受本人业务票证。",
                409,
            );
        const throttle = await this.pool.query<{ attempts: number }>(
            `INSERT INTO assistant.platform_login_attempts AS entry(key,attempts,expires_at) VALUES($1,1,NOW()+INTERVAL '1 minute')
      ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN entry.expires_at<=NOW() THEN 1 ELSE entry.attempts+1 END, expires_at=CASE WHEN entry.expires_at<=NOW() THEN NOW()+INTERVAL '1 minute' ELSE entry.expires_at END RETURNING attempts`,
            [`binding:${hash([principal.tenantId, principal.id])}`],
        );
        if ((throttle.rows[0]?.attempts ?? 6) > 5)
            throw new ServiceError("RATE_LIMITED", "绑定尝试过多，请稍后重试。", 429);
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            await this.credentials.save(
                {
                    tenantId: principal.tenantId,
                    userId: principal.id,
                    serverId,
                    fingerprint: target.fingerprint,
                    token: parsed.data.token,
                    source: "manual",
                    hours: this.config.businessCredentialHours,
                },
                client,
            );
            await client.query(
                "INSERT INTO assistant.mcp_binding_audit(id,tenant_id,user_id,server_id,action) VALUES($1,$2,$3,$4,'bind')",
                [randomUUID(), principal.tenantId, principal.id, serverId],
            );
            await this.owner(principal);
            const current = this.target(serverId);
            if (!current.server.enabled || current.fingerprint !== target.fingerprint)
                throw required();
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
        return { ok: true };
    }

    /** 平台账号删除流程中撤销该 userId 下全部凭据。 */
    async revokeForAccount(client: PoolClient, userId: string) {
        const removed = await this.credentials.removeAll(client, userId);
        for (const row of removed)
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
            await this.credentials.remove(principal.tenantId, principal.id, serverId, client);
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
        const rows = await this.credentials.list(principal.tenantId, principal.id);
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
                const row = rows.find((entry) => entry.server_id === target.server.serverId);
                if (
                    target.server.authentication !== "current-user" ||
                    !row ||
                    row.credential_version !== 2 ||
                    row.status !== "saved" ||
                    row.target_fingerprint !== target.fingerprint ||
                    row.expires_at.getTime() <= Date.now()
                )
                    return;

                // 钉扎使用 v2 binding_id：保存新票证后旧 Run 无法静默沿用。
                await this.credentials.markRun(this.pool, {
                    runId,
                    tenantId: principal.tenantId,
                    userId: principal.id,
                    serverId: row.server_id,
                    bindingId: row.binding_id,
                });
                ids.push(row.server_id);
                versions.push(row.binding_id);
            }),
        );
        return { serverIds: ids, version: hash(versions.sort()) };
    }

    /** MCP 运行时按 Run 上下文取出本人保存的业务 Bearer（含 Run 钉扎校验）。 */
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
        await this.owner(principal);
        const target = this.target(context.serverId);
        if (!target.server.enabled || target.server.authentication !== "current-user")
            throw required();
        const token = await this.credentials.resolve({
            tenantId: principal.tenantId,
            userId: principal.id,
            serverId: context.serverId,
            fingerprint: target.fingerprint,
            ...(context.runId === undefined ? {} : { runId: context.runId }),
        });
        const current = this.target(context.serverId);
        if (!current.server.enabled || current.fingerprint !== target.fingerprint) throw required();
        return token;
    }
}
