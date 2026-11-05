/** 平台身份与账号认证。 */

import type { Pool } from "pg";

// Additive, idempotent schema migration. Keep these columns when rolling forward after a failed deployment.
// Once host accounts exist, dropping the type/home information would lose authentication boundaries.
export async function addHostAccountType(pool: Pool) {
    await pool.query(`ALTER TABLE assistant.platform_accounts
    ADD COLUMN IF NOT EXISTS account_type TEXT NOT NULL DEFAULT 'local'
    CHECK(account_type IN ('local','host'))`);
}

/** 为 platform_host_identities 增加 home_account_id（幂等）。 */
export async function addHostHomeAccount(pool: Pool) {
    await pool.query(`ALTER TABLE assistant.platform_host_identities
    ADD COLUMN IF NOT EXISTS home_account_id TEXT REFERENCES assistant.platform_accounts(id)`);
}
