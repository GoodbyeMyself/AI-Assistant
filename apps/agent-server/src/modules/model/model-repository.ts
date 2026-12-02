/** 模型配置与访问范围。 */

import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { VerifiedPrincipal } from "@assistant/context";
import type { ModelDto, ModelProviderCredentialDto } from "@assistant/contracts";
import { ServiceError } from "../../shared/errors.js";

export interface ModelRecord extends Omit<ModelDto, "keyConfigured" | "keySource"> {
    encryptedKey?: string;
}

export interface ModelProviderCredentialRecord extends ModelProviderCredentialDto {
    encryptedKey: string;
}
export interface ModelState {
    revision: number;
    items: ModelRecord[];
    credentials?: ModelProviderCredentialRecord[];
}
export interface ModelRepository {
    initialize(seed: () => ModelState): Promise<ModelState>;
    save(
        state: ModelState,
        revision: number,
        principal: VerifiedPrincipal,
        id: string,
    ): Promise<void>;
}

/** 模型配置乐观锁冲突。 */
export const modelConflict = () =>
    new ServiceError("MODEL_CONFIGURATION_CONFLICT", "模型配置已变化，请刷新后重试。", 409);

export class MemoryModelRepository implements ModelRepository {
    private state?: ModelState;

    /** 初始化依赖与当前状态。 */
    initialize(seed: () => ModelState): Promise<ModelState> {
        this.state ??= structuredClone(seed());
        return Promise.resolve(structuredClone(this.state));
    }

    /** 保存当前状态。 */
    save(state: ModelState, revision: number): Promise<void> {
        if (revision !== this.state?.revision) throw modelConflict();
        this.state = structuredClone(state);
        return Promise.resolve();
    }
}

/** Single deployment registry, protected by the platform's existing exclusive runner lease. */
export class PostgresModelRepository implements ModelRepository {
    /** 初始化实例依赖与状态。 */
    constructor(private readonly pool: Pool) {}

    /** 初始化依赖与当前状态。 */
    async initialize(seed: () => ModelState): Promise<ModelState> {
        await this.pool.query(`CREATE TABLE IF NOT EXISTS assistant.model_configuration (
      id text PRIMARY KEY CHECK(id='deployment'), revision integer NOT NULL,
      record jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now())`);
        const current = await this.pool.query<{ record: ModelState }>(
            "SELECT record FROM assistant.model_configuration WHERE id='deployment'",
        );
        if (current.rows[0]) return current.rows[0].record;
        const initial = seed();
        await this.pool.query(
            "INSERT INTO assistant.model_configuration(id,revision,record) VALUES('deployment',$1,$2) ON CONFLICT DO NOTHING",
            [initial.revision, JSON.stringify(initial)],
        );
        const saved = await this.pool.query<{ record: ModelState }>(
            "SELECT record FROM assistant.model_configuration WHERE id='deployment'",
        );
        if (!saved.rows[0]) throw new Error("Model registry initialization failed.");
        return saved.rows[0].record;
    }

    /** 保存当前状态。 */
    async save(
        state: ModelState,
        revision: number,
        principal: VerifiedPrincipal,
        id: string,
    ): Promise<void> {
        const db = await this.pool.connect();
        try {
            await db.query("BEGIN");
            const updated = await db.query(
                "UPDATE assistant.model_configuration SET revision=$1,record=$2,updated_at=now() WHERE id='deployment' AND revision=$3",
                [state.revision, JSON.stringify(state), revision],
            );
            if (updated.rowCount !== 1) throw modelConflict();
            await db.query(
                "INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome) VALUES($1,$2,$3,'model.configuration.updated',$4,'success')",
                [randomUUID(), principal.id, principal.tenantId, id],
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
