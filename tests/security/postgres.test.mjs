/** 验证 postgres 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { SecurityRepository } from "../../apps/agent-server/dist/modules/security/repository.js";
import { SecurityService } from "../../apps/agent-server/dist/modules/security/service.js";
const require = createRequire(new URL("../../apps/agent-server/package.json", import.meta.url));
const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl && !decodeURIComponent(new URL(databaseUrl).pathname).endsWith("_test"))
    throw new Error("Security database tests require a dedicated *_test database.");

test(
    "PostgreSQL reservations serialize across clients, recover unknown usage, CAS and audit are atomic",
    { skip: !databaseUrl },
    async () => {
        const { Pool } = require("pg");
        const pool = new Pool({ connectionString: databaseUrl, max: 4 });
        const lease = await pool.connect();
        let previous;
        let ownsLease = false;
        let touchedState = false;
        const marker = `security-test-${randomUUID()}`;
        const principal = {
            id: marker,
            tenantId: marker,
            displayName: "Mock",
            permissionScopes: ["platform:admin"],
            authorizedObjectIds: [],
            authorizationRef: "mock",
        };
        try {
            const lock = await lease.query("SELECT pg_try_advisory_lock(74102832) AS locked");
            assert.equal(
                lock.rows[0].locked,
                true,
                "A running platform must not share this test database",
            );
            ownsLease = true;
            await pool.query("CREATE SCHEMA IF NOT EXISTS assistant");
            const exists = await pool.query(
                "SELECT to_regclass('assistant.security_state') AS name",
            );
            if (exists.rows[0].name)
                previous = (
                    await pool.query(
                        "SELECT record FROM assistant.security_state WHERE id='deployment'",
                    )
                ).rows[0]?.record;
            const repository = new SecurityRepository(pool);
            const security = new SecurityService(repository);
            touchedState = true;
            await security.initialize();
            const config = await security.configuration(principal);
            const saved = await security.save(
                {
                    ...config,
                    policy: {
                        ...config.policy,
                        paused: false,
                        userDailyTokens: 5000,
                        tenantDailyTokens: 1000000000,
                        platformDailyTokens: 10000000000,
                        userOverrides: [],
                    },
                },
                principal,
            );
            const audit = await pool.query(
                "SELECT before_record,after_record FROM assistant.security_configuration_audit WHERE actor_id=$1 ORDER BY created_at DESC LIMIT 1",
                [marker],
            );
            assert.equal(audit.rows[0].after_record.revision, saved.revision);
            const secondRepository = new SecurityRepository(pool);
            const second = new SecurityService(secondRepository);
            // Do not initialize another live process: only the lease owner performs startup recovery.
            const ids = [randomUUID(), randomUUID()];
            const settled = await Promise.allSettled([
                security.reserve(ids[0], principal, 100, 128),
                second.reserve(ids[1], principal, 100, 128),
            ]);
            assert.equal(settled.filter((v) => v.status === "fulfilled").length, 1);
            const before = await security.configuration(principal);
            await assert.rejects(second.save(config, principal), {
                code: "SECURITY_CONFIGURATION_CONFLICT",
            });
            assert.equal((await security.configuration(principal)).revision, before.revision);
            const recovered = new SecurityService(new SecurityRepository(pool));
            await recovered.initialize();
            const status = await recovered.status(principal);
            assert.equal(status.user.unknownTokens, 4324);
            assert.equal(status.user.reservedTokens, 0);
            await assert.rejects(recovered.reserve(randomUUID(), principal, 100, 128), {
                code: "TOKEN_BUDGET_EXCEEDED",
            });
            const call = ids[settled.findIndex((v) => v.status === "fulfilled")];
            await recovered.settle(call, 0); // Recovery removed the orphan; a late callback cannot refund it.
            assert.equal((await recovered.status(principal)).user.chargedTokens, 4324);
        } finally {
            if (touchedState && previous)
                await pool.query(
                    "UPDATE assistant.security_state SET record=$1 WHERE id='deployment'",
                    [JSON.stringify(previous)],
                );
            else if (touchedState)
                await pool
                    .query("DELETE FROM assistant.security_state WHERE id='deployment'")
                    .catch(() => undefined);
            if (ownsLease)
                await pool
                    .query("DELETE FROM assistant.security_configuration_audit WHERE actor_id=$1", [
                        marker,
                    ])
                    .catch(() => undefined);
            if (ownsLease)
                await lease.query("SELECT pg_advisory_unlock(74102832)").catch(() => undefined);
            lease.release();
            await pool.end();
        }
    },
);
