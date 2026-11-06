/**
 * v2 本人业务凭据：平台侧加密存储、按 Run 钉扎解析。
 *
 * 保存时不探测 MCP，业务有效性由实际工具调用校验。
 */

import type { Pool, PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ServiceError } from "../../../shared/errors.js";
import type { McpCredentialCipher } from "./crypto.js";

/** 存储中的一条本人凭据；credential 为 AES-GCM 密文。 */
export interface BusinessCredentialRow {
    tenant_id: string;
    user_id: string;
    server_id: string;
    binding_id: string;
    credential_version: number;
    target_fingerprint: string;
    credential: string;
    source: "host" | "manual";
    source_issuer_ref: string | null;
    expires_at: Date;
    status: "saved" | "revoked" | "expired";
}

const credentialPayload = z.object({ token: z.string().min(1).max(8192) }).strict();

/** 密文 AAD：绑定主体、目标、版本与 binding_id，防止密文被挪到其他绑定。 */
export const businessCredentialScope = (
    row: Pick<
        BusinessCredentialRow,
        "tenant_id" | "user_id" | "server_id" | "binding_id" | "target_fingerprint"
    >,
) =>
    JSON.stringify([
        row.tenant_id,
        row.user_id,
        row.server_id,
        row.binding_id,
        2,
        row.target_fingerprint,
    ]);

/** 平台侧 v2 凭据仓储；不保存业务角色，也不解释业务错误语义。 */
export class BusinessCredentials {
    /** 初始化仓储依赖。 */
    constructor(
        private readonly pool: Pool,
        private readonly cipher: McpCredentialCipher,
    ) {}

    /** 建表；旧表保留但不读取，不做数据迁移。 */
    async setup() {
        await this.pool.query(`CREATE TABLE IF NOT EXISTS assistant.mcp_business_credentials (
      tenant_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES assistant.platform_accounts(id),
      server_id TEXT NOT NULL,
      binding_id TEXT NOT NULL UNIQUE,
      credential_version INTEGER NOT NULL CHECK (credential_version = 2),
      target_fingerprint TEXT NOT NULL,
      credential TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('host','manual')),
      source_issuer_ref TEXT,
      expires_at TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('saved','revoked','expired')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (tenant_id,user_id,server_id));
      CREATE INDEX IF NOT EXISTS mcp_business_credentials_user_idx
        ON assistant.mcp_business_credentials(tenant_id, user_id);`);
    }

    /** 解密并校验载荷；密钥不匹配时失败而不是返回空凭据。 */
    private read(row: BusinessCredentialRow) {
        return credentialPayload.parse(
            JSON.parse(
                this.cipher.decrypt(businessCredentialScope(row), row.credential),
            ) as unknown,
        );
    }

    /**
     * 保存或替换一条本人凭据。
     * 生成新的 binding_id，使旧 Run 无法静默沿用被替换的业务身份。
     */
    async save(
        input: {
            tenantId: string;
            userId: string;
            serverId: string;
            fingerprint: string;
            token: string;
            source: "host" | "manual";
            issuerRef?: string;
            hours: number;
        },
        client: Pool | PoolClient = this.pool,
    ) {
        if (
            !Number.isInteger(input.hours) ||
            input.hours < 1 ||
            input.hours > 24 ||
            !credentialPayload.safeParse({ token: input.token }).success ||
            (input.source === "host" && !input.issuerRef)
        )
            throw required();
        const row = {
            tenant_id: input.tenantId,
            user_id: input.userId,
            server_id: input.serverId,
            binding_id: randomUUID(),
            target_fingerprint: input.fingerprint,
        };
        const encrypted = this.cipher.encrypt(
            businessCredentialScope(row),
            JSON.stringify({ token: input.token }),
        );
        await client.query(
            `INSERT INTO assistant.mcp_business_credentials(
                tenant_id,user_id,server_id,binding_id,credential_version,target_fingerprint,
                credential,source,source_issuer_ref,expires_at,status)
             VALUES($1,$2,$3,$4,2,$5,$6,$7,$8,NOW()+$9*INTERVAL '1 hour','saved')
             ON CONFLICT(tenant_id,user_id,server_id) DO UPDATE SET
                binding_id=EXCLUDED.binding_id,
                credential_version=EXCLUDED.credential_version,
                target_fingerprint=EXCLUDED.target_fingerprint,
                credential=EXCLUDED.credential,
                source=EXCLUDED.source,
                source_issuer_ref=EXCLUDED.source_issuer_ref,
                expires_at=EXCLUDED.expires_at,
                status='saved',
                updated_at=NOW()`,
            [
                row.tenant_id,
                row.user_id,
                row.server_id,
                row.binding_id,
                row.target_fingerprint,
                encrypted,
                input.source,
                input.issuerRef ?? null,
                input.hours,
            ],
        );
        return row.binding_id;
    }

    /** 列出该平台账号的全部凭据行；调用方负责按目标指纹过滤。 */
    async list(tenantId: string, userId: string) {
        const result = await this.pool.query<BusinessCredentialRow>(
            "SELECT * FROM assistant.mcp_business_credentials WHERE tenant_id=$1 AND user_id=$2",
            [tenantId, userId],
        );
        return result.rows;
    }

    /**
     * 解析可用业务 Token。
     *
     * 只校验平台侧可证明的属性：归属、目标指纹、保留期、状态与 Run 钉扎；
     * 不推断业务角色，也不把解析成功当作业务授权已通过。
     */
    async resolve(input: {
        tenantId: string;
        userId: string;
        serverId: string;
        fingerprint: string;
        runId?: string;
    }): Promise<string> {
        const row = (
            await this.pool.query<BusinessCredentialRow>(
                "SELECT * FROM assistant.mcp_business_credentials WHERE tenant_id=$1 AND user_id=$2 AND server_id=$3",
                [input.tenantId, input.userId, input.serverId],
            )
        ).rows[0];
        if (
            !row ||
            row.credential_version !== 2 ||
            row.tenant_id !== input.tenantId ||
            row.user_id !== input.userId ||
            row.server_id !== input.serverId ||
            row.status !== "saved" ||
            row.target_fingerprint !== input.fingerprint ||
            row.expires_at.getTime() <= Date.now()
        )
            throw required();

        if (input.runId) {
            const pin = await this.pool.query(
                "SELECT 1 FROM assistant.mcp_binding_runs WHERE run_id=$1 AND server_id=$2 AND tenant_id=$3 AND user_id=$4 AND binding_id=$5",
                [input.runId, input.serverId, input.tenantId, input.userId, row.binding_id],
            );
            if (!pin.rowCount)
                throw new ServiceError(
                    "MCP_BINDING_CHANGED",
                    "业务授权已变化，请重新发起运行并确认。",
                    409,
                );
        }
        const token = this.read(row).token;
        // Run 钉扎查询期间可能发生替换或撤销，返回秘密前再次核对当前绑定。
        const current = (
            await this.pool.query<BusinessCredentialRow>(
                "SELECT * FROM assistant.mcp_business_credentials WHERE tenant_id=$1 AND user_id=$2 AND server_id=$3",
                [input.tenantId, input.userId, input.serverId],
            )
        ).rows[0];
        if (
            !current ||
            current.binding_id !== row.binding_id ||
            current.status !== "saved" ||
            current.credential_version !== 2 ||
            current.target_fingerprint !== input.fingerprint ||
            current.expires_at.getTime() <= Date.now()
        )
            throw required();
        return token;
    }

    /** Run 开始时钉扎当前 binding_id；已存在则保留首次钉扎。 */
    async markRun(
        client: Pool | PoolClient,
        input: {
            runId: string;
            tenantId: string;
            userId: string;
            serverId: string;
            bindingId: string;
        },
    ) {
        await client.query(
            "INSERT INTO assistant.mcp_binding_runs(run_id,server_id,tenant_id,user_id,binding_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(run_id,server_id) DO NOTHING",
            [input.runId, input.serverId, input.tenantId, input.userId, input.bindingId],
        );
    }

    /** 撤销本人凭据并清除密文，保留最小状态供页面区分未保存与已撤销。 */
    async remove(
        tenantId: string,
        userId: string,
        serverId: string,
        client: Pool | PoolClient = this.pool,
    ) {
        const result = await client.query(
            "UPDATE assistant.mcp_business_credentials SET status='revoked',credential='',updated_at=NOW() WHERE tenant_id=$1 AND user_id=$2 AND server_id=$3",
            [tenantId, userId, serverId],
        );
        return (result.rowCount ?? 0) > 0;
    }

    /** 账号删除或禁用时撤销来源为宿主的凭据，返回被撤销的目标。 */
    async revokeHost(client: PoolClient, userId: string) {
        const removed = await client.query<{ tenant_id: string; server_id: string }>(
            "DELETE FROM assistant.mcp_business_credentials WHERE user_id=$1 AND source='host' RETURNING tenant_id,server_id",
            [userId],
        );
        return removed.rows;
    }

    /** 账号删除时清空该用户的全部凭据，返回被删除的目标。 */
    async removeAll(client: PoolClient, userId: string) {
        const removed = await client.query<{ tenant_id: string; server_id: string }>(
            "DELETE FROM assistant.mcp_business_credentials WHERE user_id=$1 RETURNING tenant_id,server_id",
            [userId],
        );
        return removed.rows;
    }
}

/** 未授权或凭据失效时的统一拒绝。 */
const required = () =>
    new ServiceError(
        "MCP_AUTH_REQUIRED",
        "请先保存本人的业务票证，或由宿主重新接续业务身份。",
        403,
    );
