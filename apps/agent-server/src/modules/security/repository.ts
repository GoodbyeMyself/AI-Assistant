/** 安全策略、额度预留与运行准入。 */

import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { VerifiedPrincipal } from "@assistant/context";
import {
    securityConfigurationSchema,
    type SecurityConfiguration,
    type SecurityBudgetTotals,
} from "@assistant/contracts";
import { ServiceError } from "../../shared/errors.js";

export interface BudgetCounter extends SecurityBudgetTotals {
    day: string;
    tenantId: string;
    userId: string;
}
export interface Reservation {
    key: string;
    amount: number;
}
export interface SecurityState {
    configuration: SecurityConfiguration;
    counters: Record<string, BudgetCounter>;
    reservations: Record<string, Reservation>;
}
export interface SecurityAudit {
    principal: VerifiedPrincipal;
    before: SecurityConfiguration;
    after: SecurityConfiguration;
}

/** 默认安全策略与空计数器/预留表。 */
const initial = (): SecurityState => ({
    configuration: securityConfigurationSchema.parse({ revision: 0, policy: {} }),
    counters: {},
    reservations: {},
});

/** PostgreSQL row lock serializes reservation, settlement and configuration.
 * The existing exclusive deployment runner lease owns crash recovery. Memory is test/dev only. */
export class SecurityRepository {
    private state = initial();
    private tail: Promise<unknown> = Promise.resolve();

    /** 初始化实例依赖与状态。 */
    constructor(private readonly pool?: Pool) {}

    /** 初始化依赖与当前状态。 */
    async initialize(): Promise<void> {
        if (this.pool) {
            await this.pool.query(`CREATE TABLE IF NOT EXISTS assistant.security_state (
        id text PRIMARY KEY CHECK(id='deployment'), record jsonb NOT NULL);
        CREATE TABLE IF NOT EXISTS assistant.security_configuration_audit (
        id uuid PRIMARY KEY, tenant_id text NOT NULL, actor_id text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(), before_record jsonb NOT NULL, after_record jsonb NOT NULL)`);
            await this.pool.query(
                "INSERT INTO assistant.security_state(id,record) VALUES('deployment',$1) ON CONFLICT DO NOTHING",
                [JSON.stringify(initial())],
            );
        }
        await this.transaction((state) => {
            state.configuration = securityConfigurationSchema.parse(state.configuration);
            for (const r of Object.values(state.reservations)) {
                const counter = state.counters[r.key];
                if (!counter) throw new Error("Invalid security reservation.");
                counter.reservedTokens -= r.amount;
                counter.unknownTokens += r.amount;
                counter.unknownCalls++;
            }
            state.reservations = {};
        });
    }

    /** 读取当前状态。 */
    async read<T>(operation: (state: SecurityState) => T): Promise<T> {
        if (!this.pool) {
            await this.tail;
            return operation(structuredClone(this.state));
        }
        try {
            const row = await this.pool.query<{ record: SecurityState }>(
                "SELECT record FROM assistant.security_state WHERE id='deployment'",
            );
            if (!row.rows[0]) throw new Error("Security state missing.");
            return operation(row.rows[0].record);
        } catch (error) {
            if (error instanceof ServiceError) throw error;
            throw new ServiceError(
                "SECURITY_STORAGE_UNAVAILABLE",
                "安全额度存储暂不可用，已停止新模型调用。",
                503,
            );
        }
    }

    /** 串行化读写安全状态；Postgres 行锁，内存单进程队列。 */
    transaction<T>(operation: (state: SecurityState) => T, audit?: SecurityAudit): Promise<T> {
        /** 在内存克隆或 Postgres 行锁事务中应用 operation。 */
        const execute = async (): Promise<T> => {
            if (!this.pool) {
                const next = structuredClone(this.state);
                const result = operation(next);
                this.state = next;
                return result;
            }
            const db = await this.pool.connect().catch(() => {
                throw new ServiceError(
                    "SECURITY_STORAGE_UNAVAILABLE",
                    "安全额度存储暂不可用，已停止新模型调用。",
                    503,
                );
            });
            try {
                await db.query("BEGIN");
                const row = await db.query<{ record: SecurityState }>(
                    "SELECT record FROM assistant.security_state WHERE id='deployment' FOR UPDATE",
                );
                if (!row.rows[0]) throw new Error("Security state missing.");
                const next = row.rows[0].record;
                const result = operation(next);
                await db.query(
                    "UPDATE assistant.security_state SET record=$1 WHERE id='deployment'",
                    [JSON.stringify(next)],
                );
                if (audit)
                    await db.query(
                        "INSERT INTO assistant.security_configuration_audit(id,tenant_id,actor_id,before_record,after_record) VALUES($1,$2,$3,$4,$5)",
                        [
                            randomUUID(),
                            audit.principal.tenantId,
                            audit.principal.id,
                            JSON.stringify(audit.before),
                            JSON.stringify(audit.after),
                        ],
                    );
                await db.query("COMMIT");
                return result;
            } catch (error) {
                await db.query("ROLLBACK").catch(() => undefined);
                if (error instanceof ServiceError) throw error;
                throw new ServiceError(
                    "SECURITY_STORAGE_UNAVAILABLE",
                    "安全额度存储暂不可用，已停止新模型调用。",
                    503,
                );
            } finally {
                db.release();
            }
        };
        const result = this.tail.then(execute);
        this.tail = result.catch(() => undefined);
        return result;
    }
}
