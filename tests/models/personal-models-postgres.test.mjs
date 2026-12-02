/** 验证 personal-models-postgres 的行为与边界。 */

import { testProviders } from "../helpers/model-provider-packages.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { ModelService } from "../../apps/agent-server/dist/modules/model/model-service.js";
import { ScopedModelService } from "../../apps/agent-server/dist/modules/model/scoped-model-service.js";
import { PostgresModelRepository } from "../../apps/agent-server/dist/modules/model/model-repository.js";

const alice = {
    id: "alice",
    tenantId: "tenant",
    displayName: "Alice",
    authorizationRef: "test",
    permissionScopes: [],
    authorizedObjectIds: [],
};
const bob = { ...alice, id: "bob" };

/** 提供输入。 */
const input = (revision = 0) => ({
    revision,
    id: "main",
    name: "Test model",
    provider: "deepseek",
    region: "cn",
    model: "test-model",
    apiKey: "fake-test-key",
    enabled: true,
    isDefault: true,
    maxTokens: 1024,
    temperature: 0,
});
const databaseUrl = process.env.PERSONAL_MODELS_TEST_DATABASE_URL;
if (databaseUrl && !decodeURIComponent(new URL(databaseUrl).pathname).endsWith("_models_test"))
    throw new Error("Use an empty dedicated *_models_test database only.");
test(
    "real PostgreSQL + Mock provider: personal records persist, CAS rejects stale writes and ciphertext is owner-bound",
    { skip: !databaseUrl },
    async () => {
        const require = createRequire(
            new URL("../../apps/agent-server/package.json", import.meta.url),
        );
        const { Pool } = require("pg");
        const pool = new Pool({ connectionString: databaseUrl, max: 4 });
        const lease = await pool.connect();
        let locked = false,
            created = false;
        try {
            locked = (await lease.query("SELECT pg_try_advisory_lock(74102837) AS locked")).rows[0]
                .locked;
            assert.equal(locked, true);
            const existing = await pool.query(
                "SELECT tablename FROM pg_tables WHERE schemaname='assistant'",
            );
            assert.equal(
                existing.rows.length,
                0,
                "Dedicated test database must not contain assistant tables",
            );
            created = true;
            await pool.query(
                "CREATE SCHEMA IF NOT EXISTS assistant;CREATE TABLE assistant.audit_events(id TEXT PRIMARY KEY,owner_id TEXT,tenant_id TEXT,action TEXT,resource_id TEXT,outcome TEXT)",
            );
            const env = { MODEL_ENCRYPTION_KEY: randomBytes(32).toString("hex") };

            const providers = await testProviders();

            /** 提供hub。 */
            const hub = () =>
                new ScopedModelService(
                    new ModelService(
                        new PostgresModelRepository(pool),
                        env,
                        async () => {},
                        undefined,
                        providers,
                    ),
                    env,
                    pool,
                    async () => {},
                );
            const first = hub();
            await first.initialize();
            const a = await first.personalFor(alice),
                b = await first.personalFor(bob);
            await a.saveProviderCredential(
                {
                    revision: 0,
                    provider: "deepseek",
                    region: "cn",
                    name: "Alice credential",
                    apiKey: "fake-alice-provider-key",
                },
                alice,
            );
            const sharedInput = input(1);
            delete sharedInput.apiKey;
            await a.save(sharedInput, alice);
            await b.save({ ...input(), apiKey: "fake-bob-test-key" }, bob);
            assert.notEqual(first.list(alice).items[0].id, first.list(bob).items[0].id);
            const restarted = hub();
            await restarted.initialize();
            assert.equal(restarted.list(alice).items.length, 1);
            assert.equal(
                (await restarted.personalFor(alice)).list(alice, true).items[0].keySource,
                "provider",
            );
            assert.equal((await restarted.personalFor(bob)).list(bob, true).credentials, undefined);
            assert.throws(
                () =>
                    restarted.modelForVersion(
                        first.version(first.list(alice).items[0].id, alice),
                        bob,
                    ),
                { code: "MODEL_UNAVAILABLE" },
            );
            await a.save({ ...sharedInput, revision: 2 }, alice, "main");
            await assert.rejects(
                (await restarted.personalFor(alice)).save(
                    { ...sharedInput, revision: 2 },
                    alice,
                    "main",
                ),
                {
                    code: "MODEL_CONFIGURATION_CONFLICT",
                },
            );
            const rows = await pool.query(
                "SELECT tenant_id,user_id,record FROM assistant.personal_model_configuration",
            );
            assert.ok(!JSON.stringify(rows.rows).includes("fake-alice-provider-key"));
            assert.ok(!JSON.stringify(rows.rows).includes("fake-bob-test-key"));
            const aliceRow = rows.rows.find((row) => row.user_id === alice.id);
            await pool.query(
                "UPDATE assistant.personal_model_configuration SET record=$1 WHERE tenant_id=$2 AND user_id=$3",
                [JSON.stringify(aliceRow.record), bob.tenantId, bob.id],
            );
            await assert.rejects(hub().initialize(), { code: "MODEL_CREDENTIAL_UNAVAILABLE" });
        } finally {
            if (created)
                await pool.query(
                    "DROP TABLE IF EXISTS assistant.personal_model_configuration,assistant.model_configuration,assistant.audit_events",
                );
            if (locked) await lease.query("SELECT pg_advisory_unlock(74102837)");
            lease.release();
            await pool.end();
        }
    },
);
