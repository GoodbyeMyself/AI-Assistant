/** 模型配置与访问范围；本文件实现 personal-model-schema.ts。 */

import type { Pool } from "pg";

/** Additive schema migration. Existing shared model state and key format are unchanged. */
export async function initializePersonalModelSchema(pool: Pool): Promise<void> {
    await pool.query(`CREATE TABLE IF NOT EXISTS assistant.personal_model_configuration (
    tenant_id TEXT NOT NULL,user_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>=0),record JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(tenant_id,user_id))`);
}
