/** 独立 Web 平台账号：本地/宿主登录、会话 Cookie 与管理员 CRUD。 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import type { VerifiedPrincipal } from "@assistant/context";
import type { EmbedIdentityProvider } from "../identity.js";
import { ServiceError } from "../../../shared/errors.js";
import { hashPassword, verifyPassword } from "./password.js";
import type { PlatformAccountsConfig } from "./config.js";
import { addHostAccountType } from "./migrations/20261103-host-direct-login.js";

const usernameSchema = z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9._-]{2,63}$/);
const passwordSchema = z
    .string()
    .min(12)
    .max(128)
    .refine((p) => Buffer.byteLength(p, "utf8") <= 256);
const createSchema = z
    .object({
        username: usernameSchema,
        displayName: z.string().trim().min(1).max(100),
        password: passwordSchema,
        role: z.enum(["user", "admin"]).default("user"),
    })
    .strict();
const cookieName = "assistant_platform_session";

/** 会话 digest 的 SHA-256（Cookie 仅存明文 token 一次）。 */
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
interface PublicUserRow {
    id: string;
    username: string;
    displayName: string;
    role: "user" | "admin";
    disabled: boolean;
    createdAt: Date;
    accountType: "local" | "host";
}
interface UserRow {
    id: string;
    username: string;
    display_name: string;
    password_hash: string;
    role: "user" | "admin";
    disabled: boolean;
    account_type: "local" | "host";
}

const denied = () => new ServiceError("UNAUTHENTICATED", "账号、密码不正确或账号不可用。", 401);

/** 判断平台账号。 */
export const isPlatformAccount = (principal: VerifiedPrincipal) =>
    principal.authorizationRef.startsWith("platform-account:");

/** 平台账号会话与 MCP 业务凭据分离，Cookie 不充当 MCP Token。 */
export class PlatformAccountService {
    revokeMcpBindings?: (client: PoolClient, userId: string) => Promise<void>;
    private dummyHash = "";
    private hashing = 0;

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly pool: Pool,
        readonly config: PlatformAccountsConfig,
    ) {}

    /** 建表、宿主账号类型迁移，并在空库时 bootstrap 首个 admin。 */
    async setup() {
        await this.pool
            .query(`CREATE SCHEMA IF NOT EXISTS assistant; CREATE TABLE IF NOT EXISTS assistant.platform_accounts (
      id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('user','admin')),
      disabled BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      CREATE TABLE IF NOT EXISTS assistant.platform_account_sessions (
        digest TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES assistant.platform_accounts(id), expires_at TIMESTAMPTZ NOT NULL);
      CREATE INDEX IF NOT EXISTS platform_account_sessions_expiry ON assistant.platform_account_sessions(expires_at);
      CREATE TABLE IF NOT EXISTS assistant.platform_login_attempts (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at TIMESTAMPTZ NOT NULL);
      CREATE INDEX IF NOT EXISTS platform_login_attempts_expiry ON assistant.platform_login_attempts(expires_at);
      CREATE TABLE IF NOT EXISTS assistant.platform_account_audit (
        id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, target_id TEXT NOT NULL, action TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());`);
        await addHostAccountType(this.pool);
        this.dummyHash = await hashPassword(randomBytes(32).toString("hex"));
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            await client.query("SELECT pg_advisory_xact_lock(74102835)");
            const existing = await client.query(
                "SELECT 1 FROM assistant.platform_accounts LIMIT 1",
            );
            if (!existing.rowCount) {
                const bootstrap = this.config.bootstrapAdmin;
                if (!bootstrap)
                    throw new Error("Configure bootstrapAdmin for the first platform account.");
                const id = `platform-user:${randomUUID()}`;
                await client.query(
                    "INSERT INTO assistant.platform_accounts(id,username,display_name,password_hash,role) VALUES($1,$2,$3,$4,'admin')",
                    [id, bootstrap.username, bootstrap.displayName, bootstrap.passwordHash],
                );
                await client.query(
                    "INSERT INTO assistant.platform_account_audit(id,actor_id,target_id,action) VALUES($1,$2,$2,'bootstrap')",
                    [randomUUID(), id],
                );
            }
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    /** 检查来源。 */
    assertOrigin(request: Request, mutation = false) {
        const origin = request.headers.get("origin");
        if (
            request.headers.get("sec-fetch-site") === "cross-site" ||
            (origin !== null && !this.config.browserOrigins.includes(origin)) ||
            (mutation &&
                (!origin ||
                    !this.config.browserOrigins.includes(origin) ||
                    request.headers.get("x-platform-request") !== "1"))
        )
            throw new ServiceError("FORBIDDEN", "请求来源不受信任。", 403);
    }

    /** 从 Cookie 解析 assistant_platform_session（须唯一且为 64 位 hex）。 */
    private sessionToken(request: Request): string | undefined {
        const matches = (request.headers.get("cookie") ?? "")
            .split(";")
            .map((p) => p.trim())
            .filter((p) => p.startsWith(cookieName + "="));
        if (!matches.length) return undefined;
        if (matches.length !== 1) throw denied();
        const token = matches[0]!.slice(cookieName.length + 1);
        if (!/^[a-f0-9]{64}$/.test(token)) throw denied();
        return token;
    }

    /** 判断是否包含会话Cookie。 */
    hasSessionCookie(request: Request) {
        return (request.headers.get("cookie") ?? "")
            .split(";")
            .some((p) => p.trim().startsWith(cookieName + "="));
    }

    /** Set-Cookie 头：/api/ 路径、HttpOnly、SameSite=Strict。 */
    cookie(token: string, clear = false) {
        return `${cookieName}=${token}; Path=/api/; HttpOnly; SameSite=Strict; Max-Age=${clear ? 0 : this.config.sessionHours * 3600}${this.config.localHttp ? "" : "; Secure"}`;
    }

    /** 将 DB 用户行映射为 VerifiedPrincipal（authorizationRef 含 session digest）。 */
    private principal(user: UserRow, sessionDigest: string): VerifiedPrincipal {
        return {
            id: user.id,
            displayName: user.display_name,
            tenantId: this.config.tenantId,
            permissionScopes: user.role === "admin" ? ["platform:admin"] : [],
            authorizedObjectIds: [],
            authorizationRef: `platform-account:${sessionDigest}`,
        };
    }

    /** 后台学习只使用仍启用的本人模型作用域。 */
    async memoryOwnerActive(tenantId: string, id: string): Promise<boolean> {
        if (tenantId !== this.config.tenantId) return true;
        // 持久任务也可能来自宿主认证。仅存在但已停用的平台账号需要在此拒绝。
        const result = await this.pool.query<{ disabled: boolean }>(
            "SELECT disabled FROM assistant.platform_accounts WHERE id=$1",
            [id],
        );
        return result.rows[0]?.disabled !== true;
    }

    /** 校验平台 session Cookie 并返回当前登录主体。 */
    async authenticate(request: Request): Promise<VerifiedPrincipal> {
        this.assertOrigin(request, !["GET", "HEAD", "OPTIONS"].includes(request.method));
        const token = this.sessionToken(request);
        if (!token) throw denied();
        const hash = digest(token);
        const result = await this.pool.query<UserRow>(
            "SELECT a.* FROM assistant.platform_account_sessions s JOIN assistant.platform_accounts a ON a.id=s.account_id WHERE s.digest=$1 AND s.expires_at>NOW() AND NOT a.disabled",
            [hash],
        );
        const user = result.rows[0];
        if (!user) throw denied();
        return this.principal(user, hash);
    }

    /** 限制并发 bcrypt 操作，防止登录风暴占满 CPU。 */
    private async hash<T>(operation: () => Promise<T>): Promise<T> {
        if (this.hashing >= 4)
            throw new ServiceError("RATE_LIMITED", "登录请求较多，请稍后重试。", 429);
        this.hashing++;
        try {
            return await operation();
        } finally {
            this.hashing--;
        }
    }

    /** 按 key 递增登录/改密尝试计数，超限则 RATE_LIMITED。 */
    private async throttle(key: string, limit: number, seconds = 900) {
        await this.pool.query(
            "DELETE FROM assistant.platform_login_attempts WHERE expires_at<=NOW()",
        );
        const result = await this.pool.query<{ attempts: number }>(
            `INSERT INTO assistant.platform_login_attempts AS entry(key,attempts,expires_at)
      VALUES($1,1,NOW()+$2*INTERVAL '1 second') ON CONFLICT(key) DO UPDATE SET attempts=entry.attempts+1 RETURNING attempts`,
            [key, seconds],
        );
        if ((result.rows[0]?.attempts ?? limit + 1) > limit)
            throw new ServiceError("RATE_LIMITED", "登录尝试过多，请稍后重试。", 429);
    }

    /** 用户名密码登录，签发新 session 并返回 Set-Cookie 值。 */
    async login(raw: unknown, request: Request): Promise<string> {
        this.assertOrigin(request, true);
        const parsed = z
            .object({ username: usernameSchema, password: z.string().min(1).max(128) })
            .strict()
            .safeParse(raw);
        if (!parsed.success) throw denied();
        const { username, password } = parsed.data;
        const key = `user:${digest(username)}`;
        await this.throttle("global", 120, 60);
        await this.throttle(key, 10);
        const users = await this.pool.query<UserRow>(
            "SELECT * FROM assistant.platform_accounts WHERE username=$1",
            [username],
        );
        const user = users.rows[0];
        const valid = await this.hash(() =>
            verifyPassword(
                password,
                user?.account_type === "host"
                    ? this.dummyHash
                    : (user?.password_hash ?? this.dummyHash),
            ),
        );
        if (!valid || !user || user.disabled || user.account_type === "host") throw denied();
        const token = randomBytes(32).toString("hex");
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            const current = await client.query<UserRow>(
                "SELECT * FROM assistant.platform_accounts WHERE id=$1 FOR UPDATE",
                [user.id],
            );
            if (
                !current.rows[0] ||
                current.rows[0].disabled ||
                current.rows[0].password_hash !== user.password_hash
            )
                throw denied();
            await client.query(
                "DELETE FROM assistant.platform_account_sessions WHERE expires_at<=NOW()",
            );
            await client.query(
                "DELETE FROM assistant.platform_login_attempts WHERE expires_at<=NOW() OR key=$1",
                [key],
            );
            await client.query(
                "DELETE FROM assistant.platform_account_sessions WHERE digest IN (SELECT digest FROM assistant.platform_account_sessions WHERE account_id=$1 ORDER BY expires_at DESC OFFSET 19)",
                [user.id],
            );
            await client.query(
                "INSERT INTO assistant.platform_account_sessions(digest,account_id,expires_at) VALUES($1,$2,NOW()+$3*INTERVAL '1 hour')",
                [digest(token), user.id, this.config.sessionHours],
            );
            await client.query(
                "INSERT INTO assistant.platform_account_audit(id,actor_id,target_id,action) VALUES($1,$2,$2,'login')",
                [randomUUID(), user.id],
            );
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
        return this.cookie(token);
    }

    /** 删除 session digest 并清除 Cookie。 */
    async logout(request: Request) {
        this.assertOrigin(request, true);
        const token = this.sessionToken(request);
        if (token)
            await this.pool.query(
                "DELETE FROM assistant.platform_account_sessions WHERE digest=$1",
                [digest(token)],
            );
        return this.cookie("", true);
    }

    /** 校验平台管理员权限，不满足时拒绝访问。 */
    private admin(principal: VerifiedPrincipal) {
        if (!isPlatformAccount(principal) || !principal.permissionScopes.includes("platform:admin"))
            throw new ServiceError("FORBIDDEN", "需要平台账号管理员权限。", 403);
    }

    /** 当前主体是 local 还是 host 直连账号。 */
    async accountType(principal: VerifiedPrincipal): Promise<"local" | "host"> {
        const result = await this.pool.query<{ account_type: "local" | "host" }>(
            "SELECT account_type FROM assistant.platform_accounts WHERE id=$1 AND NOT disabled",
            [principal.id],
        );
        const account = result.rows[0];
        if (!account) throw denied();
        return account.account_type;
    }

    /** 列出当前状态。 */
    async list(principal: VerifiedPrincipal) {
        this.admin(principal);
        const result = await this.pool.query<PublicUserRow>(
            'SELECT id,username,display_name AS "displayName",role,disabled,created_at AS "createdAt",account_type AS "accountType" FROM assistant.platform_accounts ORDER BY created_at,id LIMIT 500',
        );
        return { items: result.rows };
    }

    /** 创建当前状态。 */
    async create(raw: unknown, principal: VerifiedPrincipal) {
        this.admin(principal);
        const parsed = createSchema.safeParse(raw);
        if (!parsed.success)
            throw new ServiceError(
                "INVALID_INPUT",
                "账号格式或密码长度不合法，密码需 12–128 个字符。",
                400,
            );
        const input = parsed.data;
        const hash = await this.hash(() => hashPassword(input.password));
        const id = `platform-user:${randomUUID()}`;
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            await client.query("SELECT pg_advisory_xact_lock(74102835)");
            const count = await client.query<{ count: number }>(
                "SELECT COUNT(*)::int AS count FROM assistant.platform_accounts",
            );
            if ((count.rows[0]?.count ?? 0) >= 500)
                throw new ServiceError("ACCOUNT_LIMIT", "当前部署账号数量已达上限。", 409);
            const result = await client.query(
                "INSERT INTO assistant.platform_accounts(id,username,display_name,password_hash,role) VALUES($1,$2,$3,$4,$5) ON CONFLICT(username) DO NOTHING RETURNING id",
                [id, input.username, input.displayName, hash, input.role],
            );
            if (!result.rowCount) throw new ServiceError("ACCOUNT_EXISTS", "账号已存在。", 409);
            await client.query(
                "INSERT INTO assistant.platform_account_audit(id,actor_id,target_id,action) VALUES($1,$2,$3,'create')",
                [randomUUID(), principal.id, id],
            );
            await client.query("COMMIT");
            return { id };
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    /** 设置禁用。 */
    async setDisabled(id: string, disabled: boolean, principal: VerifiedPrincipal) {
        this.admin(principal);
        if (id === principal.id) throw new ServiceError("INVALID_INPUT", "不能停用当前账号。", 400);
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            const result = await client.query(
                "UPDATE assistant.platform_accounts SET disabled=$2 WHERE id=$1 RETURNING id",
                [id, disabled],
            );
            if (!result.rowCount) throw new ServiceError("NOT_FOUND", "账号不存在。", 404);
            if (disabled) await this.revokeMcpBindings?.(client, id);
            await client.query(
                "DELETE FROM assistant.platform_account_sessions WHERE account_id=$1",
                [id],
            );
            await client.query(
                "INSERT INTO assistant.platform_account_audit(id,actor_id,target_id,action) VALUES($1,$2,$3,$4)",
                [randomUUID(), principal.id, id, disabled ? "disable" : "enable"],
            );
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    /** 重置密码。 */
    async resetPassword(id: string, raw: unknown, principal: VerifiedPrincipal) {
        this.admin(principal);
        if (id === principal.id)
            throw new ServiceError("INVALID_INPUT", "请使用修改密码功能更新当前账号密码。", 400);
        const input = z.object({ password: passwordSchema }).strict().safeParse(raw);
        if (!input.success) throw new ServiceError("INVALID_INPUT", "密码需 12–128 个字符。", 400);
        const hash = await this.hash(() => hashPassword(input.data.password));
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            const target = await client.query<{ account_type: string }>(
                "SELECT account_type FROM assistant.platform_accounts WHERE id=$1 FOR UPDATE",
                [id],
            );
            if (!target.rowCount) throw new ServiceError("NOT_FOUND", "账号不存在。", 404);
            if (target.rows[0]?.account_type === "host")
                throw new ServiceError(
                    "INVALID_INPUT",
                    "宿主账号通过原系统登录，不能设置本地密码。",
                    400,
                );
            const result = await client.query(
                "UPDATE assistant.platform_accounts SET password_hash=$2 WHERE id=$1 RETURNING id",
                [id, hash],
            );
            if (!result.rowCount) throw new ServiceError("NOT_FOUND", "账号不存在。", 404);
            await this.revokeMcpBindings?.(client, id);
            await client.query(
                "DELETE FROM assistant.platform_account_sessions WHERE account_id=$1",
                [id],
            );
            await client.query(
                "INSERT INTO assistant.platform_account_audit(id,actor_id,target_id,action) VALUES($1,$2,$3,'password-reset')",
                [randomUUID(), principal.id, id],
            );
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    /** 已登录用户修改密码：验证旧密码、撤销 MCP 绑定与会话。 */
    async changePassword(raw: unknown, principal: VerifiedPrincipal) {
        const input = z
            .object({ currentPassword: z.string().min(1).max(128), password: passwordSchema })
            .strict()
            .safeParse(raw);
        if (!input.success)
            throw new ServiceError("INVALID_INPUT", "新密码需 12–128 个字符。", 400);
        await this.throttle(`password:${principal.id}`, 10);
        const user = (
            await this.pool.query<UserRow>(
                "SELECT * FROM assistant.platform_accounts WHERE id=$1",
                [principal.id],
            )
        ).rows[0];
        if (user?.account_type === "host")
            throw new ServiceError("INVALID_INPUT", "宿主账号密码由原系统管理。", 400);
        if (
            !user ||
            !(await this.hash(() => verifyPassword(input.data.currentPassword, user.password_hash)))
        )
            throw denied();
        const hash = await this.hash(() => hashPassword(input.data.password));
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            const updated = await client.query(
                "UPDATE assistant.platform_accounts SET password_hash=$2 WHERE id=$1 AND password_hash=$3 AND NOT disabled RETURNING id",
                [user.id, hash, user.password_hash],
            );
            if (!updated.rowCount) throw denied();
            await this.revokeMcpBindings?.(client, user.id);
            await client.query(
                "DELETE FROM assistant.platform_account_sessions WHERE account_id=$1",
                [user.id],
            );
            await client.query(
                "INSERT INTO assistant.platform_account_audit(id,actor_id,target_id,action) VALUES($1,$2,$2,'password-change')",
                [randomUUID(), user.id],
            );
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }
}

/** 平台 Cookie 优先于 legacy embed 身份；无效 Cookie 不回退为业务账号。 */
export function withPlatformAccounts(
    legacy: EmbedIdentityProvider,
    accounts: PlatformAccountService,
): EmbedIdentityProvider {
    /** 宿主/embed 路径：走 legacy IdP，并剥离 platform:* 管理 scope。 */
    const businessIdentity = async (authorization: string | null, request?: Request) => {
        const principal = await legacy.authenticate(authorization, request);
        // Business roles do not grant deployment administration in account mode.
        return {
            ...principal,
            permissionScopes: principal.permissionScopes.filter(
                (scope) => !scope.startsWith("platform:"),
            ),
        };
    };
    return {
        authenticate: (authorization, request) => {
            // Host embedding continues to authenticate with the host's trusted identity.
            // A platform cookie from another tab must not replace the business actor.
            if (
                request &&
                ["/api/v1/embed/tickets", "/api/v1/embed/web-tickets"].includes(
                    new URL(request.url).pathname,
                )
            )
                return businessIdentity(authorization, request);
            if (!authorization && request && accounts.hasSessionCookie(request))
                return accounts.authenticate(request);
            return businessIdentity(authorization, request);
        },
        issueTemporaryCredential: (principal) => {
            if (isPlatformAccount(principal))
                throw new ServiceError(
                    "FORBIDDEN",
                    "平台账号尚未绑定业务系统，不能签发业务嵌入凭证。",
                    403,
                );
            return legacy.issueTemporaryCredential(principal);
        },
    };
}
