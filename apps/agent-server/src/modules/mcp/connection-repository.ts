/** MCP 连接、账号绑定与调用交互。 */

import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { VerifiedPrincipal } from "@assistant/context";
import type { HttpMcpServer } from "./http-management.js";
import { ServiceError } from "../../shared/errors.js";
import { McpCredentialCipher } from "./accounts/crypto.js";

export interface McpAuthProfile {
    id: string;
    label: string;
    origin: string;
    authentication: HttpMcpServer["authentication"];
    localDemoHttp: boolean;
    bearerTokenEnv?: string | undefined;
    discoveryTokenEnv?: string | undefined;
    requireWriteProof?: boolean | undefined;
}
export interface McpRegistryState {
    /** 运行时凭证；各持久化实现必须加密保存，禁止回显。 */
    tokens?: Record<string, string>;
    discoveryTokens?: Record<string, string>;
    revision: number;
    connections: { config: HttpMcpServer; authProfileId: string; bindingId?: string }[];
    profiles: McpAuthProfile[];
}
export interface McpConnectionRepository {
    readonly persistence: "postgres" | "memory";
    initialize(seed: () => McpRegistryState): Promise<McpRegistryState>;
    save(
        state: McpRegistryState,
        previousRevision: number,
        principal: VerifiedPrincipal,
        action: string,
        serverId: string,
    ): Promise<void>;
    auditProtectionRead(principal: VerifiedPrincipal, serverId: string): Promise<void>;
}

/** MCP 配置乐观锁冲突（revision 不匹配）。 */
export const connectionConflict = () =>
    new ServiceError("MCP_CONFIGURATION_CONFLICT", "配置已被修改，请刷新后重试。", 409);

export class MemoryMcpConnectionRepository implements McpConnectionRepository {
    readonly persistence = "memory";
    private state?: McpRegistryState;

    /** 初始化依赖与当前状态。 */
    initialize(seed: () => McpRegistryState): Promise<McpRegistryState> {
        this.state ??= structuredClone(seed());
        return Promise.resolve(structuredClone(this.state));
    }

    /** 保存当前状态。 */
    save(state: McpRegistryState, revision: number): Promise<void> {
        if (this.state?.revision !== revision) throw connectionConflict();
        this.state = structuredClone(state);
        return Promise.resolve();
    }

    /** 内存实现：防护审计读取为 no-op。 */
    auditProtectionRead(): Promise<void> {
        return Promise.resolve();
    }
}

/** The platform's exclusive database runner lease also owns this registry cache. */
export class PostgresMcpConnectionRepository implements McpConnectionRepository {
    readonly persistence = "postgres";

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly pool: Pool,
        private readonly master = process.env["MODEL_ENCRYPTION_KEY"] ?? "",
    ) {}

    /** 共享票证和发现凭证分别按用途、连接、地址和认证方式绑定加密。 */
    private credentials(state: McpRegistryState, encrypt: boolean): McpRegistryState {
        if (
            !Object.keys(state.tokens ?? {}).length &&
            !Object.keys(state.discoveryTokens ?? {}).length
        )
            return state;
        const cipher = new McpCredentialCipher(this.master);
        const copy = structuredClone(state);
        for (const kind of ["tokens", "discoveryTokens"] as const) {
            const credentials = copy[kind];
            if (!credentials) continue;
            for (const [id, value] of Object.entries(credentials)) {
                const entry = state.connections.find((item) => item.config.serverId === id);
                if (!entry) throw new Error("Orphaned MCP credential.");
                const scope = JSON.stringify([
                    kind === "tokens" ? "shared-mcp" : "discovery-mcp",
                    id,
                    entry.config.endpoint,
                    entry.authProfileId,
                ]);
                credentials[id] = encrypt
                    ? cipher.encrypt(scope, value)
                    : cipher.decrypt(scope, value);
            }
        }
        return copy;
    }

    /** 记录 MCP 防护审计读取尝试（不含业务数据）。 */
    async auditProtectionRead(principal: VerifiedPrincipal, serverId: string): Promise<void> {
        await this.pool.query(
            "INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome) VALUES($1,$2,$3,'mcp.protection_audit.read',$4,'attempt')",
            [randomUUID(), principal.id, principal.tenantId, serverId],
        );
    }

    /** 初始化依赖与当前状态。 */
    async initialize(seed: () => McpRegistryState): Promise<McpRegistryState> {
        await this.pool.query(`CREATE TABLE IF NOT EXISTS assistant.mcp_configuration (
      id text PRIMARY KEY CHECK (id='deployment'), revision integer NOT NULL,
      record jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now())`);
        const current = await this.pool.query<{ record: McpRegistryState }>(
            "SELECT record FROM assistant.mcp_configuration WHERE id='deployment'",
        );
        if (current.rows[0]) return this.credentials(current.rows[0].record, false);
        const initial = seed();
        await this.pool.query(
            "INSERT INTO assistant.mcp_configuration(id,revision,record) VALUES('deployment',$1,$2) ON CONFLICT DO NOTHING",
            [initial.revision, JSON.stringify(this.credentials(initial, true))],
        );
        const saved = await this.pool.query<{ record: McpRegistryState }>(
            "SELECT record FROM assistant.mcp_configuration WHERE id='deployment'",
        );
        if (!saved.rows[0]) throw new Error("MCP registry initialization failed.");
        return this.credentials(saved.rows[0].record, false);
    }

    /** 保存当前状态。 */
    async save(
        state: McpRegistryState,
        revision: number,
        principal: VerifiedPrincipal,
        action: string,
        serverId: string,
    ): Promise<void> {
        const db = await this.pool.connect();
        try {
            await db.query("BEGIN");
            const updated = await db.query(
                "UPDATE assistant.mcp_configuration SET revision=$1,record=$2,updated_at=now() WHERE id='deployment' AND revision=$3",
                [state.revision, JSON.stringify(this.credentials(state, true)), revision],
            );
            if (updated.rowCount !== 1) throw connectionConflict();
            await db.query(
                "INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome) VALUES($1,$2,$3,$4,$5,'success')",
                [randomUUID(), principal.id, principal.tenantId, action, serverId],
            );
            await db.query("COMMIT");
        } catch (error) {
            await db.query("ROLLBACK");
            throw error;
        } finally {
            db.release();
        }
    }
}
