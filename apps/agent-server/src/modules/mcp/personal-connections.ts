/**
 * 已退役的用户私有 MCP registry。
 *
 * ADR-102 起个人自定义 MCP 不再对外提供：HTTP 入口返回 410，Run 不加载其工具与来源，
 * 管理页仅保留退役提示。本模块只用于保留历史记录与密文的读写实现，生产装配不再引用；
 * 新代码不得重新接入，连接登记统一走平台管理的 MCP 连接。
 */

import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { VerifiedPrincipal } from "@assistant/context";
import { McpConnectionService } from "./connection-service.js";
import {
    MemoryMcpConnectionRepository,
    connectionConflict,
    type McpConnectionRepository,
    type McpRegistryState,
} from "./connection-repository.js";
import { McpCredentialCipher } from "./accounts/crypto.js";
import { DynamicMcpRuntime } from "../../composition/dynamic-mcp-runtime.js";
import type { ConfiguredMcpRuntime } from "../../composition/mcp-bootstrap.js";
import { ServiceError } from "../../shared/errors.js";

interface Owner {
    tenantId: string;
    userId: string;
}

const keyFor = (owner: Owner) => JSON.stringify([owner.tenantId, owner.userId]);

const ownerFor = (principal: VerifiedPrincipal): Owner => ({
    tenantId: principal.tenantId,
    userId: principal.id,
});

/** 个人 MCP serverId 前缀，与平台连接 namespace 隔离。 */
const prefixFor = (owner: Owner) =>
    `p_${createHash("sha256").update(keyFor(owner)).digest("hex").slice(0, 16)}_`;

class PersonalRepository implements McpConnectionRepository {
    readonly persistence = "postgres";

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly pool: Pool,
        private readonly cipher: McpCredentialCipher,
        private readonly owner: Owner,
    ) {}

    /** 加密 registry 的 AAD：personal-mcp + tenant + user。 */
    private scope() {
        return JSON.stringify(["personal-mcp", this.owner.tenantId, this.owner.userId]);
    }

    /** 初始化依赖与当前状态。 */
    async initialize(seed: () => McpRegistryState) {
        const result = await this.pool.query<{ credential: string }>(
            "SELECT credential FROM assistant.personal_mcp_configuration WHERE tenant_id=$1 AND user_id=$2",
            [this.owner.tenantId, this.owner.userId],
        );
        return result.rows[0]
            ? (JSON.parse(
                  this.cipher.decrypt(this.scope(), result.rows[0].credential),
              ) as McpRegistryState)
            : seed();
    }

    /** 保存当前状态。 */
    async save(
        state: McpRegistryState,
        revision: number,
        principal: VerifiedPrincipal,
        action: string,
        serverId: string,
    ) {
        if (keyFor(ownerFor(principal)) !== keyFor(this.owner))
            throw new ServiceError("FORBIDDEN", "Personal MCP owner mismatch.", 403);
        const db = await this.pool.connect();
        try {
            await db.query("BEGIN");
            const encrypted = this.cipher.encrypt(this.scope(), JSON.stringify(state));
            const result =
                revision === 0
                    ? await db.query(
                          "INSERT INTO assistant.personal_mcp_configuration(tenant_id,user_id,revision,credential) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,user_id) DO UPDATE SET revision=EXCLUDED.revision,credential=EXCLUDED.credential WHERE assistant.personal_mcp_configuration.revision=$5",
                          [
                              this.owner.tenantId,
                              this.owner.userId,
                              state.revision,
                              encrypted,
                              revision,
                          ],
                      )
                    : await db.query(
                          "UPDATE assistant.personal_mcp_configuration SET revision=$3,credential=$4 WHERE tenant_id=$1 AND user_id=$2 AND revision=$5",
                          [
                              this.owner.tenantId,
                              this.owner.userId,
                              state.revision,
                              encrypted,
                              revision,
                          ],
                      );
            if (result.rowCount !== 1) throw connectionConflict();
            await db.query(
                "INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome) VALUES($1,$2,$3,$4,$5,'success')",
                [randomUUID(), principal.id, principal.tenantId, `personal.${action}`, serverId],
            );
            await db.query("COMMIT");
        } catch (error) {
            await db.query("ROLLBACK");
            throw error;
        } finally {
            db.release();
        }
    }

    /** 个人 MCP 不提供平台级 protection-audit 代理。 */
    auditProtectionRead(): Promise<void> {
        return Promise.reject(
            new ServiceError("FORBIDDEN", "Personal MCP does not expose platform audit.", 403),
        );
    }
}

/** 按用户懒加载 Personal McpConnectionService 与 DynamicMcpRuntime。 */
export class PersonalMcpConnections {
    private readonly entries = new Map<
        string,
        Promise<{ service: McpConnectionService; runtime: DynamicMcpRuntime }>
    >();
    private readonly cipher: McpCredentialCipher;

    /** 初始化实例依赖与状态。 */
    constructor(
        environment: NodeJS.ProcessEnv,
        private readonly pool?: Pool,
    ) {
        this.cipher = new McpCredentialCipher(environment["MODEL_ENCRYPTION_KEY"] ?? "");
    }

    /** 初始化依赖与当前状态。 */
    async initialize() {
        if (!this.pool) return;
        await this.pool.query(
            "CREATE TABLE IF NOT EXISTS assistant.personal_mcp_configuration(tenant_id TEXT NOT NULL,user_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>=0),credential TEXT NOT NULL,PRIMARY KEY(tenant_id,user_id))",
        );
        const owners = await this.pool.query<{ tenant_id: string; user_id: string }>(
            "SELECT tenant_id,user_id FROM assistant.personal_mcp_configuration",
        );
        for (const owner of owners.rows)
            await this.load({ tenantId: owner.tenant_id, userId: owner.user_id });
    }

    /** 加载当前状态。 */
    private load(owner: Owner) {
        const key = keyFor(owner);
        const current = this.entries.get(key);
        if (current) return current;
        if (this.entries.size >= 1000)
            throw new ServiceError(
                "MCP_REGISTRY_LIMIT",
                "Personal MCP registry capacity reached.",
                409,
            );
        const loading = (async () => {
            const repository = this.pool
                ? new PersonalRepository(this.pool, this.cipher, owner)
                : new MemoryMcpConnectionRepository();
            const service = new McpConnectionService(
                repository,
                { MCP_AUTH_PROFILES: "[]" },
                () => undefined,
                undefined,
                undefined,
                undefined,
                { ...owner, prefix: prefixFor(owner) },
            );
            await service.initialize();
            const runtime = new DynamicMcpRuntime(() => service.runtimeConfiguration());
            service.statusProvider = () =>
                runtime.serverStatuses.map((row) => ({
                    ...row,
                    serverId: String(row["serverId"]).slice(prefixFor(owner).length),
                }));
            return { service, runtime };
        })();
        this.entries.set(key, loading);
        void loading.catch(() => {
            if (this.entries.get(key) === loading) this.entries.delete(key);
        });
        return loading;
    }

    /** 返回当前主体的个人 MCP 管理 Service。 */
    async forUser(principal: VerifiedPrincipal) {
        return (await this.load(ownerFor(principal))).service;
    }

    /** 个人 MCP Tool 快照；未加载 registry 时返回空 tools。 */
    async snapshot(principal: VerifiedPrincipal) {
        const entry = this.entries.get(keyFor(ownerFor(principal)));
        if (!entry) return { tools: [], version: "personal:none" };
        return (await entry).runtime.snapshot();
    }

    /** Evidence 查询的 serverId 是否属于该用户的 prefix 命名空间。 */
    ownsServer(serverId: string, principal: VerifiedPrincipal) {
        return serverId.startsWith(prefixFor(ownerFor(principal)));
    }
    resolveEvidence: NonNullable<ConfiguredMcpRuntime["resolveEvidence"]> = async (
        query,
        principal,
    ) => {
        if (!this.ownsServer(query.serverId, principal))
            throw new ServiceError("FORBIDDEN", "Personal MCP owner mismatch.", 403);
        const entry = this.entries.get(keyFor(ownerFor(principal)));
        if (!entry) throw new ServiceError("NOT_FOUND", "Personal MCP not found.", 404);
        return (await entry).runtime.resolveEvidence(query, principal);
    };

    /** 关闭当前状态。 */
    async close() {
        await Promise.allSettled(
            [...this.entries.values()].map(async (entry) => (await entry).runtime.close()),
        );
    }
}
