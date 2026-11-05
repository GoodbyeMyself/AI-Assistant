/** 平台身份与账号认证。 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { VerifiedPrincipal } from "@assistant/context";
import type { EmbedIdentityProvider } from "../identity.js";
import type { PlatformAccountService } from "./service.js";
import { ServiceError } from "../../../shared/errors.js";
import { addHostHomeAccount } from "./migrations/20261103-host-direct-login.js";

/** SHA-256 摘要，用于 ticket 存储键与 subject_key。 */
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

/** 宿主登录交接无效或过期时的统一 401。 */
const invalid = () =>
    new ServiceError("INVALID_HANDOFF", "登录交接已失效，请从宿主助手重新打开。", 401);
interface Handoff {
    credential: string;
    subject: string;
    origin: string;
    expiresAt: number;
}
interface HostIdentityRow {
    account_id: string;
    home_account_id: string | null;
}

/** A host login proves an external identity, never ownership of a platform account. */
export class HostHandoffService {
    prepareMcpGrants?: (
        principal: VerifiedPrincipal,
    ) => Promise<(client: PoolClient, accountId: string) => Promise<void>>;
    revokeHostMcpGrants?: (client: PoolClient, accountId: string) => Promise<void>;
    private readonly tickets = new Map<string, Handoff>();

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly pool: Pool,
        private readonly accounts: PlatformAccountService,
        private readonly identity: EmbedIdentityProvider,
        private readonly issuer: string,
        private readonly sourceName: string,
    ) {}

    /** 建表并执行 home_account_id 等宿主账号迁移。 */
    async setup() {
        await this.pool.query(`CREATE TABLE IF NOT EXISTS assistant.platform_host_identities (
      subject_key TEXT PRIMARY KEY, issuer TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES assistant.platform_accounts(id),
      source_name TEXT NOT NULL, display_name TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(account_id,issuer));`);
        await addHostHomeAccount(this.pool);
    }

    /** 由 issuer、租户与宿主用户 id 生成稳定的 subject_key。 */
    private subject(principal: VerifiedPrincipal) {
        return hash(JSON.stringify([this.issuer, principal.tenantId, principal.id]));
    }

    /** 创建当前状态。 */
    async create(request: Request, targetOrigin: unknown) {
        if (
            typeof targetOrigin !== "string" ||
            !this.accounts.config.browserOrigins.includes(targetOrigin)
        )
            throw new ServiceError("FORBIDDEN", "独立助手地址未获部署批准。", 403);
        // Deliberately use the configured host provider, ignoring any platform cookie.
        const principal = await this.identity.authenticate(
            request.headers.get("authorization"),
            request,
        );
        const now = Date.now();
        for (const [key, value] of this.tickets)
            if (value.expiresAt <= now) this.tickets.delete(key);
        if (this.tickets.size >= 2000)
            throw new ServiceError("RATE_LIMITED", "登录交接请求较多，请稍后重试。", 429);
        const ticket = randomBytes(32).toString("hex");
        const expiresAt = now + 300_000;
        this.tickets.set(hash(ticket), {
            credential: this.identity.issueTemporaryCredential(principal),
            subject: this.subject(principal),
            origin: targetOrigin,
            expiresAt,
        });
        return { ticket, expiresAt: new Date(expiresAt).toISOString() };
    }

    /** 读取当前状态。 */
    private async read(ticket: unknown, request: Request) {
        this.accounts.assertOrigin(request, true);
        if (typeof ticket !== "string" || !/^[a-f0-9]{64}$/.test(ticket)) throw invalid();
        const key = hash(ticket);
        const record = this.tickets.get(key);
        if (!record || record.expiresAt <= Date.now()) {
            this.tickets.delete(key);
            throw invalid();
        }
        if (request.headers.get("origin") !== record.origin) throw invalid();
        const principal = await this.identity.authenticate(`Bearer ${record.credential}`);
        if (this.subject(principal) !== record.subject) throw invalid();
        // Recheck after asynchronous authentication; another request may have consumed it.
        if (this.tickets.get(key) !== record || record.expiresAt <= Date.now()) throw invalid();
        return { key, record, principal };
    }

    /** 预览 ticket：是否已关联、是否与当前 Cookie 会话冲突。 */
    async inspect(ticket: unknown, request: Request) {
        const { record, principal } = await this.read(ticket, request);
        const result = await this.pool.query<HostIdentityRow>(
            "SELECT account_id,home_account_id FROM assistant.platform_host_identities WHERE subject_key=$1",
            [record.subject],
        );
        const row = result.rows[0];
        const current = await this.current(request);
        const conflict = Boolean(current && row?.account_id !== current.id);
        return {
            sourceName: this.sourceName,
            displayName: principal.displayName,
            linked: Boolean(result.rowCount),
            conflict,
            canLink: Boolean(
                conflict &&
                current &&
                (!row || row.home_account_id === row.account_id) &&
                (await this.accounts.accountType(current)) === "local",
            ),
            ...(current ? { currentDisplayName: current.displayName } : {}),
        };
    }

    /** 从平台 Cookie 解析当前账号；纯 401 视为未登录。 */
    private async current(request: Request) {
        if (!this.accounts.hasSessionCookie(request)) return undefined;
        try {
            return await this.accounts.authenticate(request);
        } catch (error) {
            // A verified one-time host login may replace an expired cookie; generic API auth never falls back.
            if (error instanceof ServiceError && error.status === 401) return undefined;
            throw error;
        }
    }

    /** 一次性 ticket 换平台会话（关联/切换/新建宿主账号）。 */
    async exchange(ticket: unknown, request: Request, link: boolean, switchAccount = false) {
        const { key, record, principal } = await this.read(ticket, request);
        const current = await this.current(request);
        if (link && !current)
            throw new ServiceError("UNAUTHENTICATED", "请先登录需要关联的平台账号。", 401);
        // Consume before awaiting the transaction: concurrent replay cannot establish a second session.
        if (this.tickets.get(key) !== record) throw invalid();
        this.tickets.delete(key);
        // Resolve upstream credentials before opening the account transaction. They never reach the browser.
        const persistMcpGrants = await this.prepareMcpGrants?.(principal);
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            // Same lock for link/exchange/unlink, including an identity that has no row yet.
            await client.query("SELECT pg_advisory_xact_lock(74102836)");
            if (record.expiresAt <= Date.now()) throw invalid();
            const row = (
                await client.query<HostIdentityRow>(
                    "SELECT account_id,home_account_id FROM assistant.platform_host_identities WHERE subject_key=$1",
                    [record.subject],
                )
            ).rows[0];
            if (row?.home_account_id) {
                const home = await client.query(
                    "SELECT 1 FROM assistant.platform_accounts WHERE id=$1 AND NOT disabled FOR UPDATE",
                    [row.home_account_id],
                );
                if (!home.rowCount) throw invalid();
            }
            if (current && row?.account_id !== current.id && !link && !switchAccount)
                throw new ServiceError(
                    "ACCOUNT_CONFLICT",
                    "当前平台账号与宿主身份不同，请明确选择切换或关联。",
                    409,
                );
            if (
                link &&
                row &&
                row.account_id !== current!.id &&
                row.home_account_id !== row.account_id
            )
                throw new ServiceError(
                    "ACCOUNT_CONFLICT",
                    "宿主身份已关联其他本地账号，请先解除原关联。",
                    409,
                );
            let accountId = link ? current!.id : row?.account_id;
            if (!accountId) {
                // Share the existing account creation lock and deployment account limit.
                await client.query("SELECT pg_advisory_xact_lock(74102835)");
                const count = await client.query<{ count: number }>(
                    "SELECT COUNT(*)::int AS count FROM assistant.platform_accounts",
                );
                if ((count.rows[0]?.count ?? 500) >= 500)
                    throw new ServiceError(
                        "ACCOUNT_LIMIT",
                        "当前部署账号数量已达上限，请联系管理员。",
                        409,
                    );
                const id = randomUUID();
                accountId = `platform-user:${id}`;
                await client.query(
                    "INSERT INTO assistant.platform_accounts(id,username,display_name,password_hash,role,account_type) VALUES($1,$2,$3,$4,'user','host')",
                    [accountId, `host.${id}`, principal.displayName.slice(0, 100), "host-only"],
                );
                await client.query(
                    "INSERT INTO assistant.platform_account_audit(id,actor_id,target_id,action) VALUES($1,$2,$2,'host-provision')",
                    [randomUUID(), accountId],
                );
            }
            // Lock the account and validate the current session again in this transaction.
            const account = await client.query<{ account_type: "local" | "host" }>(
                "SELECT account_type FROM assistant.platform_accounts WHERE id=$1 AND NOT disabled FOR UPDATE",
                [accountId],
            );
            if (!account.rowCount) throw invalid();
            if (link && account.rows[0]?.account_type !== "local")
                throw new ServiceError(
                    "INVALID_INPUT",
                    "只能主动关联本地账号，宿主账号无需关联。",
                    400,
                );
            if (current) {
                const session = await client.query(
                    "SELECT 1 FROM assistant.platform_account_sessions WHERE digest=$1 AND account_id=$2 AND expires_at>NOW()",
                    [current.authorizationRef.slice("platform-account:".length), current.id],
                );
                if (!session.rowCount) throw invalid();
            }
            if (!row || (link && row.account_id !== accountId)) {
                const existing = await client.query(
                    "SELECT 1 FROM assistant.platform_host_identities WHERE account_id=$1 AND issuer=$2",
                    [accountId, this.issuer],
                );
                if (existing.rowCount)
                    throw new ServiceError(
                        "ACCOUNT_CONFLICT",
                        "此平台账号已关联该来源的其他身份，请先解除关联。",
                        409,
                    );
                await client.query(
                    "INSERT INTO assistant.platform_host_identities(subject_key,issuer,account_id,source_name,display_name,home_account_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(subject_key) DO UPDATE SET account_id=EXCLUDED.account_id,display_name=EXCLUDED.display_name",
                    [
                        record.subject,
                        this.issuer,
                        accountId,
                        this.sourceName,
                        principal.displayName.slice(0, 100),
                        row?.home_account_id ?? (link ? null : accountId),
                    ],
                );
                if (row && row.account_id !== accountId)
                    await client.query(
                        "DELETE FROM assistant.platform_account_sessions WHERE account_id=$1",
                        [row.account_id],
                    );
            }
            if (record.expiresAt <= Date.now()) throw invalid();
            const token = randomBytes(32).toString("hex");
            await persistMcpGrants?.(client, accountId);
            await client.query(
                "DELETE FROM assistant.platform_account_sessions WHERE expires_at<=NOW() OR digest IN (SELECT digest FROM assistant.platform_account_sessions WHERE account_id=$1 ORDER BY expires_at DESC OFFSET 19)",
                [accountId],
            );
            await client.query(
                "INSERT INTO assistant.platform_account_sessions(digest,account_id,expires_at) VALUES($1,$2,NOW()+$3*INTERVAL '1 hour')",
                [hash(token), accountId, this.accounts.config.sessionHours],
            );
            if (current && current.id !== accountId)
                await client.query(
                    "DELETE FROM assistant.platform_account_sessions WHERE digest=$1",
                    [current.authorizationRef.slice("platform-account:".length)],
                );
            await client.query(
                "INSERT INTO assistant.platform_account_audit(id,actor_id,target_id,action) VALUES($1,$2,$2,$3)",
                [randomUUID(), accountId, link ? "host-link-login" : "host-login"],
            );
            await client.query("COMMIT");
            return this.accounts.cookie(token);
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    /** 列出当前状态。 */
    async list(principal: VerifiedPrincipal) {
        return {
            items: (
                await this.pool.query<{
                    sourceName: string;
                    displayName: string;
                    canUnlink: boolean;
                }>(
                    'SELECT source_name AS "sourceName",display_name AS "displayName",(home_account_id IS DISTINCT FROM account_id) AS "canUnlink" FROM assistant.platform_host_identities WHERE account_id=$1 AND issuer=$2',
                    [principal.id, this.issuer],
                )
            ).rows,
        };
    }

    /** 解除宿主身份关联并清理会话（保留独立 MCP 授权）。 */
    async unlink(principal: VerifiedPrincipal) {
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            await client.query("SELECT pg_advisory_xact_lock(74102836)");
            const session = await client.query(
                "SELECT 1 FROM assistant.platform_account_sessions s JOIN assistant.platform_accounts a ON a.id=s.account_id WHERE s.digest=$1 AND a.id=$2 AND s.expires_at>NOW() AND NOT a.disabled FOR UPDATE OF a",
                [principal.authorizationRef.slice("platform-account:".length), principal.id],
            );
            if (!session.rowCount) throw invalid();
            const identity = (
                await client.query<HostIdentityRow>(
                    "SELECT account_id,home_account_id FROM assistant.platform_host_identities WHERE account_id=$1 AND issuer=$2",
                    [principal.id, this.issuer],
                )
            ).rows[0];
            if (identity?.home_account_id === principal.id)
                throw new ServiceError(
                    "INVALID_INPUT",
                    "这是宿主直接登录账号，无需解除关联；可退出登录。",
                    400,
                );
            if (identity?.home_account_id) {
                await client.query(
                    "UPDATE assistant.platform_host_identities SET account_id=home_account_id WHERE account_id=$1 AND issuer=$2",
                    [principal.id, this.issuer],
                );
                await client.query(
                    "DELETE FROM assistant.platform_account_sessions WHERE account_id=$1",
                    [identity.home_account_id],
                );
            } else {
                await client.query(
                    "DELETE FROM assistant.platform_host_identities WHERE account_id=$1 AND issuer=$2",
                    [principal.id, this.issuer],
                );
            }
            // Revoke only host-derived grants; independent manual grants remain unchanged.
            await this.revokeHostMcpGrants?.(client, principal.id);
            await client.query(
                "DELETE FROM assistant.platform_account_sessions WHERE account_id=$1",
                [principal.id],
            );
            await client.query(
                "INSERT INTO assistant.platform_account_audit(id,actor_id,target_id,action) VALUES($1,$2,$2,'host-unlink')",
                [randomUUID(), principal.id],
            );
            await client.query("COMMIT");
            return { ok: true };
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }
}
