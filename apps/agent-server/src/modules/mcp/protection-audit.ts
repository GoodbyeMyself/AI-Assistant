/** 平台审计派发、独立服务拉取及按平台租户查询。 */

import { createHash, randomUUID } from "node:crypto";
import { assertSensitiveInputSafe, SensitiveDataError } from "@assistant/contracts";
import { createRestrictedMcpFetch } from "@assistant/mcp-client-runtime";
import type { VerifiedPrincipal } from "@assistant/context";
import type { Pool } from "pg";
import { z } from "zod";
import type { HttpMcpServer } from "./http-management.js";
import { ServiceError } from "../../shared/errors.js";

const sourceConfig = z
    .object({
        serverId: z.string().min(1).max(64),
        endpoint: z.string().url(),
        credentialEnv: z
            .string()
            .regex(/^[A-Z][A-Z0-9_]{0,99}$/)
            .optional(),
        instanceId: z.string().uuid(),
    })
    .strict();
interface QuarantineReplay {
    eventId: string;
    sequence: number;
    tenantId: string;
}

const sequence = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const backlogSchema = z
    .object({
        count: sequence,
        oldestAt: z.string().datetime().nullable(),
    })
    .strict()
    .refine(({ count, oldestAt }) => (count === 0) === (oldestAt === null));
const eventSchema = z
    .object({
        version: z.literal(1),
        sourceInstanceId: z.string().uuid(),
        eventId: z.string().uuid(),
        sequence,
        occurredAt: z.string().datetime(),
        callRef: z.string().uuid().optional(),
        toolName: z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/),
        status: z.enum(["processed", "blocked"]),
        policyDigest: z.string().regex(/^[a-f0-9]{64}$/),
        removedCount: z.number().int().min(0).max(50000),
        maskedCount: z.number().int().min(0).max(50000),
        snapshotStatus: z.enum(["present", "redacted", "missing"]),
        policySnapshot: z
            .object({
                version: z.string().min(1).max(100),
                rules: z
                    .array(
                        z
                            .object({
                                target: z.string().min(1).max(500),
                                action: z.string().min(1).max(100),
                                description: z.string().min(1).max(4000),
                            })
                            .strict(),
                    )
                    .max(100),
            })
            .strict()
            .optional(),
    })
    .strict()
    .refine(
        (event) => (event.snapshotStatus === "present") === (event.policySnapshot !== undefined),
    );
const querySchema = z
    .object({
        serverId: z.string().max(64).optional(),
        tool: z.string().max(128).optional(),
        status: z.enum(["processed", "blocked"]).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        before: z.string().max(512).optional(),
    })
    .strict();

/** 游标同步状态行，数值列由驱动以字符串返回。 */
interface SyncCursorRow {
    cursor: string | null;
}

/** 历史事件去重查询行。 */
interface EventConflictRow {
    digest: string | null;
    sequence: string | null;
}

/** 派发归属查询行。 */
interface DispatchOwnerRow {
    tenant_id: string;
    owner_id: string;
    session_id: string | null;
    run_id: string | null;
}

/** 租户分页列表查询行。 */
interface ProtectionAuditListRow {
    source_id: string;
    event_id: string;
    server_id: string;
    source_name: string;
    occurred_at: Date;
    event: unknown;
}

/** 仅以已登记的可信平台上下文建立事件归属。 */
export interface AuditDispatch {
    tenantId: string;
    principalId: string;
    sessionId?: string;
    runId?: string;
    referenceId?: string;
    toolName: string;
}

/** 派发状态区分响应收到与网络结果不确定。 */
export interface AuditDispatchReceipt {
    callRef: string;
    finish(status: "completed" | "failed" | "unknown"): Promise<void>;
}

/** 按来源串行同步，事务提交同时推进游标。 */
export class ProtectionAudit {
    private readonly configuredSources;
    private readonly managedSources = new Map<
        string,
        { source: z.infer<typeof sourceConfig>; fingerprint: string }
    >();
    private timer?: NodeJS.Timeout;
    private pending?: Promise<void>;
    private readonly requested = new Map<string, number>();
    private readonly queuedRetries = new Set<string>();
    private readonly retry = new Map<string, { after: number; delay: number }>();

    constructor(
        private readonly pool: Pool,
        private readonly targets: () => readonly { server: HttpMcpServer; fingerprint: string }[],
        private readonly environment: NodeJS.ProcessEnv,
        private readonly readManagementCredential?: (
            serverId: string,
            fingerprint: string,
        ) => Promise<string>,
    ) {
        this.configuredSources = z
            .array(sourceConfig)
            .max(50)
            .parse(JSON.parse(environment["MCP_AUDIT_SOURCES"] ?? "[]"));
        if (new Set(this.sources.map((source) => source.serverId)).size !== this.sources.length)
            throw new Error("Duplicate MCP audit source.");
    }

    private get sources() {
        return [
            ...this.configuredSources,
            ...[...this.managedSources.values()].map(({ source }) => source),
        ];
    }

    /** 通过固定只读端点识别支持审计的连接，并将实例绑定到当前连接版本。 */
    private async discoverSources() {
        const targets = this.targets();
        for (const [id, known] of this.managedSources) {
            if (
                !targets.some(
                    ({ server, fingerprint }) =>
                        server.serverId === id &&
                        server.enabled &&
                        fingerprint === known.fingerprint,
                )
            )
                this.managedSources.delete(id);
        }
        if (!this.readManagementCredential) return;
        for (const { server, fingerprint } of targets) {
            if (
                !server.enabled ||
                server.authentication !== "current-user" ||
                !server.approvals.length ||
                this.managedSources.has(server.serverId) ||
                this.configuredSources.some((source) => source.serverId === server.serverId)
            )
                continue;
            const retry = this.retry.get(server.serverId);
            if (retry && retry.after > Date.now()) continue;
            try {
                const token = await this.readManagementCredential(server.serverId, fingerprint);
                const page = await this.requestAuditPage(server, token, 0, 1);
                const { sourceInstanceId } = z
                    .object({ sourceInstanceId: z.string().uuid() })
                    .parse(page);
                if (
                    !this.targets().some(
                        (target) =>
                            target.server.serverId === server.serverId &&
                            target.server.enabled &&
                            target.fingerprint === fingerprint,
                    )
                )
                    continue;
                if (this.sources.some((source) => source.instanceId === sourceInstanceId))
                    throw new Error("Duplicate MCP audit instance.");
                this.managedSources.set(server.serverId, {
                    fingerprint,
                    source: {
                        serverId: server.serverId,
                        endpoint: server.endpoint,
                        instanceId: sourceInstanceId,
                    },
                });
                this.retry.delete(server.serverId);
            } catch {
                this.retry.set(server.serverId, { delay: 60000, after: Date.now() + 60000 });
            }
        }
    }

    /** 新表独立启用，不读取旧业务审计记录。 */
    async initialize() {
        await this.pool.query(`
            CREATE TABLE IF NOT EXISTS assistant.mcp_audit_dispatches (
                call_ref UUID PRIMARY KEY, tenant_id TEXT NOT NULL, owner_id TEXT NOT NULL,
                session_id UUID, run_id UUID, reference_id TEXT, server_id TEXT NOT NULL, source_id UUID NOT NULL,
                endpoint TEXT NOT NULL, target_version TEXT NOT NULL, tool_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'dispatched', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE TABLE IF NOT EXISTS assistant.mcp_audit_sync_state (
                source_id UUID PRIMARY KEY, server_id TEXT NOT NULL, endpoint TEXT NOT NULL, target_version TEXT NOT NULL,
                cursor BIGINT NOT NULL DEFAULT 0, synced_at TIMESTAMPTZ, last_error TEXT
            );
            ALTER TABLE assistant.mcp_audit_sync_state
                ADD COLUMN IF NOT EXISTS pending_count BIGINT,
                ADD COLUMN IF NOT EXISTS oldest_pending_at TIMESTAMPTZ;
            CREATE TABLE IF NOT EXISTS assistant.mcp_protection_audit_events (
                source_id UUID NOT NULL, event_id UUID NOT NULL, sequence BIGINT NOT NULL,
                server_id TEXT NOT NULL, source_name TEXT NOT NULL, tenant_id TEXT NOT NULL,
                owner_id TEXT NOT NULL, session_id UUID, run_id UUID,
                occurred_at TIMESTAMPTZ NOT NULL, event JSONB NOT NULL, digest TEXT NOT NULL,
                PRIMARY KEY (source_id, event_id), UNIQUE (source_id, sequence)
            );
            CREATE INDEX IF NOT EXISTS mcp_protection_audit_tenant_time
                ON assistant.mcp_protection_audit_events (tenant_id, occurred_at DESC, source_id, event_id);
            CREATE TABLE IF NOT EXISTS assistant.mcp_audit_event_quarantine (
                source_id UUID NOT NULL, sequence BIGINT NOT NULL, event_id UUID, reason TEXT NOT NULL,
                digest TEXT NOT NULL, observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                PRIMARY KEY (source_id, sequence), UNIQUE (source_id, event_id)
            );
        `);
        this.timer = setInterval(() => {
            if (!this.pending) {
                this.pending = this.sync()
                    .catch(() => undefined)
                    .finally(() => {
                        delete this.pending;
                    });
            }
        }, 5000);
        this.timer.unref();
    }

    /** 停止新拉取并等待当前批结束后再关闭数据库。 */
    async close() {
        clearInterval(this.timer);
        await this.pending;
    }

    /** 配置必须绑定当前批准地址和明确批准的持久实例。 */
    async dispatch(
        server: HttpMcpServer,
        input: AuditDispatch,
    ): Promise<AuditDispatchReceipt | undefined> {
        const source = this.sources.find((item) => item.serverId === server.serverId);
        if (!source) return undefined;
        const target = this.targets().find((item) => item.server.serverId === server.serverId);
        if (
            !source.credentialEnv &&
            this.managedSources.get(server.serverId)?.fingerprint !== target?.fingerprint
        )
            return undefined;
        if (
            !target?.server.enabled ||
            source.endpoint !== server.endpoint ||
            target.server.endpoint !== source.endpoint
        )
            throw new Error("MCP audit target changed.");
        const callRef = randomUUID();
        await this.pool.query(
            `INSERT INTO assistant.mcp_audit_dispatches
                (call_ref, tenant_id, owner_id, session_id, run_id, reference_id, server_id, source_id, endpoint, target_version, tool_name)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [
                callRef,
                input.tenantId,
                input.principalId,
                input.sessionId,
                input.runId,
                input.referenceId,
                server.serverId,
                source.instanceId,
                source.endpoint,
                target.fingerprint,
                input.toolName,
            ],
        );
        return {
            callRef,
            // 状态补记失败时保留原始派发，供 outbox 独立补采。
            finish: async (status) => {
                await this.pool
                    .query(
                        "UPDATE assistant.mcp_audit_dispatches SET status=$2 WHERE call_ref=$1",
                        [callRef, status],
                    )
                    .catch(() => undefined);
            },
        };
    }

    /** 合并已登记来源与当前租户历史，列表查询不访问 MCP。 */
    async listSources(tenantId: string) {
        const { rows: history } = await this.pool.query<{ server_id: string; source_name: string }>(
            `SELECT DISTINCT ON (server_id) server_id, source_name
                FROM assistant.mcp_protection_audit_events WHERE tenant_id=$1
                ORDER BY server_id, occurred_at DESC, event_id DESC`,
            [tenantId],
        );
        const { rows: states } = await this.pool.query<{
            source_id: string;
            target_version: string;
            synced_at: Date | null;
            last_error: string | null;
            pending_count: string | null;
            oldest_pending_at: Date | null;
        }>(
            `SELECT source_id, target_version, synced_at, last_error, pending_count, oldest_pending_at FROM assistant.mcp_audit_sync_state
                WHERE source_id=ANY($1::uuid[])`,
            [this.sources.map((source) => source.instanceId)],
        );
        const targets = this.targets();
        const configured = new Map(this.sources.map((source) => [source.serverId, source]));
        const names = new Map(history.map((row) => [row.server_id, row.source_name]));
        const ids = new Set([...configured.keys(), ...names.keys()]);
        return [...ids].sort().map((serverId) => {
            const source = configured.get(serverId);
            const target = targets.find((item) => item.server.serverId === serverId);
            const state = states.find((row) => row.source_id === source?.instanceId);
            const eligible = Boolean(
                source &&
                target?.server.enabled &&
                target.server.endpoint === source.endpoint &&
                target.server.approvals.length,
            );
            const mismatch = Boolean(state && state.target_version !== target?.fingerprint);
            const failed = Boolean(state?.last_error || this.retry.has(serverId));
            const status = !target
                ? "removed"
                : !eligible
                  ? "disabled"
                  : mismatch || failed
                    ? "delayed"
                    : state?.synced_at
                      ? "ready"
                      : "pending";
            return {
                serverId,
                name: target?.server.name ?? names.get(serverId) ?? serverId,
                status,
                canRetry: eligible && !mismatch,
                ...(state?.synced_at ? { lastSyncedAt: state.synced_at.toISOString() } : {}),
                ...(state?.pending_count != null
                    ? { pendingCount: Number(state.pending_count) }
                    : {}),
                ...(state?.oldest_pending_at
                    ? { oldestPendingAt: state.oldest_pending_at.toISOString() }
                    : {}),
                ...(eligible && (mismatch || failed)
                    ? {
                          errorCode: mismatch ? "AUDIT_SOURCE_CHANGED" : "AUDIT_SYNC_FAILED",
                      }
                    : {}),
            };
        });
    }

    /** 管理员请求固定来源提前重试，仍由原同步循环串行执行。 */
    async retrySource(serverId: string, principal: VerifiedPrincipal, input: unknown = {}) {
        const parsed = z
            .object({ eventId: z.string().uuid().optional() })
            .strict()
            .safeParse(input);
        if (!parsed.success)
            throw new ServiceError("INVALID_AUDIT_RETRY", "审计重试参数不合法。", 400);
        const source = this.sources.find((item) => item.serverId === serverId);
        const target = this.targets().find((item) => item.server.serverId === serverId);
        if (
            !source ||
            !target?.server.enabled ||
            target.server.endpoint !== source.endpoint ||
            !target.server.approvals.length
        )
            throw new ServiceError("AUDIT_SOURCE_UNAVAILABLE", "该来源当前不可重试。", 409);
        const state = await this.pool.query<{ target_version: string }>(
            "SELECT target_version FROM assistant.mcp_audit_sync_state WHERE source_id=$1",
            [source.instanceId],
        );
        if (state.rows[0] && state.rows[0].target_version !== target.fingerprint)
            throw new ServiceError("AUDIT_SOURCE_CHANGED", "审计来源已变化，请核对部署配置。", 409);

        const now = Date.now();
        if ((this.requested.get(serverId) ?? 0) > now - 5000)
            throw new ServiceError("AUDIT_RETRY_LIMITED", "请稍后再重试。", 429);
        this.requested.set(serverId, now);
        try {
            await this.pool.query(
                "INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome) VALUES($1,$2,$3,'mcp.protection_audit.retry',$4,'attempt')",
                [randomUUID(), principal.id, principal.tenantId, serverId],
            );
        } catch (error) {
            this.requested.delete(serverId);
            throw error;
        }
        if (parsed.data.eventId) {
            if (this.pending)
                throw new ServiceError("AUDIT_SYNC_BUSY", "正在同步，请稍后重试。", 409);
            const eventId = parsed.data.eventId;
            this.pending = this.replayQuarantine(
                source,
                target,
                eventId,
                principal.tenantId,
            ).finally(() => {
                delete this.pending;
            });
            await this.pending;
        } else {
            this.queuedRetries.add(serverId);
        }
        return { accepted: true as const };
    }

    /** 重采已登记的单条事件，沿用实例、指纹、摘要及派发归属校验。 */
    private async replayQuarantine(
        source: z.infer<typeof sourceConfig>,
        target: { server: HttpMcpServer; fingerprint: string },
        eventId: string,
        tenantId: string,
    ) {
        const { rows } = await this.pool.query<{ sequence: string }>(
            "SELECT sequence FROM assistant.mcp_audit_event_quarantine WHERE source_id=$1 AND event_id=$2",
            [source.instanceId, eventId],
        );
        const event = rows[0];
        if (!event) throw new ServiceError("AUDIT_REPLAY_UNAVAILABLE", "该事件当前无法重采。", 409);
        try {
            await this.syncSource(source, target.server, target.fingerprint, {
                eventId,
                sequence: sequence.parse(Number(event.sequence)),
                tenantId,
            });
        } catch {
            throw new ServiceError("AUDIT_REPLAY_UNAVAILABLE", "该事件当前无法重采。", 409);
        }
    }

    /** 仅对仍启用且地址一致的批准来源执行拉取。 */
    private async sync() {
        await this.discoverSources();
        for (const source of this.sources) {
            const target = this.targets().find(
                ({ server }) =>
                    server.enabled &&
                    server.serverId === source.serverId &&
                    server.endpoint === source.endpoint &&
                    server.approvals.length > 0,
            );
            const retry = this.retry.get(source.serverId);
            if (!target) continue;
            const forced = this.queuedRetries.delete(source.serverId);
            if (!forced && retry && retry.after > Date.now()) continue;
            try {
                await this.syncSource(source, target.server, target.fingerprint);
                this.retry.delete(source.serverId);
            } catch {
                const delay = Math.min((retry?.delay ?? 2500) * 2, 60000);
                this.retry.set(source.serverId, { delay, after: Date.now() + delay });
                await this.pool
                    .query(
                        "UPDATE assistant.mcp_audit_sync_state SET last_error=$2 WHERE source_id=$1",
                        [source.instanceId, "AUDIT_SYNC_FAILED"],
                    )
                    .catch(() => undefined);
            }
        }
    }

    /** 只向当前连接同源的固定审计端点发送管理凭证。 */
    private async requestAuditPage(
        server: HttpMcpServer,
        token: string,
        afterSequence: number,
        limit: number,
    ): Promise<unknown> {
        const endpoint = new URL("/internal/platform-audit/events/query", server.endpoint).href;
        const request = createRestrictedMcpFetch({ ...server, endpoint }, 262144);
        const response = await request(endpoint, {
            method: "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            body: JSON.stringify({ afterSequence, limit }),
            signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error("MCP audit unavailable.");
        const body = await response.text();
        if (Buffer.byteLength(body) > 262144) throw new Error("MCP audit page too large.");
        return JSON.parse(body);
    }

    /** 网络读取在事务外，提交时锁定并重新核对游标和来源。 */
    private async syncSource(
        source: z.infer<typeof sourceConfig>,
        server: HttpMcpServer,
        fingerprint: string,
        replay?: QuarantineReplay,
    ) {
        const token = source.credentialEnv
            ? this.environment[source.credentialEnv]
            : await this.readManagementCredential?.(server.serverId, fingerprint);
        if (
            !token ||
            token.length < 32 ||
            token.length > (source.credentialEnv ? 512 : 8192) ||
            /\s/.test(token) ||
            (source.credentialEnv !== undefined &&
                (source.credentialEnv === server.discoveryTokenEnv ||
                    source.credentialEnv === server.bearerTokenEnv ||
                    token === this.environment[server.discoveryTokenEnv ?? ""])) ||
            token === this.environment[server.bearerTokenEnv ?? ""]
        )
            throw new Error("Invalid MCP audit credential.");
        // 同一持久实例在同一连接下更新绑定，保留已有游标。
        await this.pool.query(
            `INSERT INTO assistant.mcp_audit_sync_state(source_id, server_id, endpoint, target_version)
                VALUES ($1,$2,$3,$4) ON CONFLICT (source_id) DO UPDATE
                SET endpoint=EXCLUDED.endpoint, target_version=EXCLUDED.target_version
                WHERE $5 AND assistant.mcp_audit_sync_state.server_id=EXCLUDED.server_id`,
            [
                source.instanceId,
                source.serverId,
                source.endpoint,
                fingerprint,
                !source.credentialEnv,
            ],
        );
        const state = await this.pool.query<SyncCursorRow>(
            "SELECT cursor FROM assistant.mcp_audit_sync_state WHERE source_id=$1 AND server_id=$2 AND endpoint=$3 AND target_version=$4",
            [source.instanceId, source.serverId, source.endpoint, fingerprint],
        );
        const cursorRow = state.rows[0];
        if (!cursorRow) throw new Error("MCP audit sync state missing.");
        const cursor = sequence.parse(Number(cursorRow.cursor));
        const afterSequence = replay ? replay.sequence - 1 : cursor;
        const page = z
            .object({
                sourceInstanceId: z.literal(source.instanceId),
                events: z.array(z.unknown()).max(100),
                nextSequence: sequence,
                backlog: backlogSchema.optional(),
            })
            .strict()
            .parse(await this.requestAuditPage(server, token, afterSequence, replay ? 1 : 100));
        const db = await this.pool.connect();
        try {
            await db.query("BEGIN");
            const locked = await db.query<SyncCursorRow>(
                "SELECT cursor FROM assistant.mcp_audit_sync_state WHERE source_id=$1 AND server_id=$2 AND endpoint=$3 AND target_version=$4 FOR UPDATE",
                [source.instanceId, source.serverId, source.endpoint, fingerprint],
            );
            const lockedRow = locked.rows[0];
            if (!lockedRow || Number(lockedRow.cursor) !== cursor) {
                await db.query("ROLLBACK");
                return;
            }
            if (
                !this.targets().some(
                    (item) =>
                        item.server.enabled &&
                        item.server.serverId === source.serverId &&
                        item.fingerprint === fingerprint &&
                        item.server.approvals.length > 0,
                )
            )
                throw new Error("MCP audit source disabled.");
            if (replay && page.events.length !== 1) throw new Error("Missing quarantine event.");
            let last = afterSequence;
            for (const raw of page.events) {
                const rawSequence = z.object({ sequence }).parse(raw).sequence;
                if (rawSequence <= last) throw new Error("MCP audit sequence out of order.");
                last = rawSequence;
                const encoded = JSON.stringify(raw);
                const parsed = eventSchema.safeParse(raw);
                const event =
                    parsed.success && Buffer.byteLength(encoded) <= 16384 ? parsed.data : undefined;
                const digest = createHash("sha256")
                    .update(event ? JSON.stringify(event) : encoded)
                    .digest("hex");
                const eventId = z.object({ eventId: z.string().uuid() }).safeParse(raw);
                if (event && event.sourceInstanceId !== source.instanceId)
                    throw new Error("MCP audit instance mismatch.");
                if (replay && (event?.eventId !== replay.eventId || last !== replay.sequence))
                    throw new Error("Quarantine event mismatch.");
                const previous = eventId.success
                    ? await db.query<EventConflictRow>(
                          `SELECT digest, sequence FROM assistant.mcp_protection_audit_events
                              WHERE source_id=$1 AND event_id=$2
                            UNION ALL SELECT digest, sequence FROM assistant.mcp_audit_event_quarantine
                              WHERE source_id=$1 AND event_id=$2`,
                          [source.instanceId, eventId.data.eventId],
                      )
                    : undefined;
                const conflict = previous?.rows[0];
                if (conflict) {
                    if (conflict.digest !== digest || Number(conflict.sequence) !== last)
                        throw new Error("MCP audit event conflict.");
                    if (!replay) continue;
                } else if (replay) {
                    throw new Error("Quarantine event no longer registered.");
                }
                const dispatch = event?.callRef
                    ? await db.query<DispatchOwnerRow>(
                          `SELECT tenant_id, owner_id, session_id, run_id FROM assistant.mcp_audit_dispatches
                        WHERE call_ref=$1 AND server_id=$2 AND source_id=$3 AND endpoint=$4 AND target_version=$5 AND tool_name=$6`,
                          [
                              event.callRef,
                              server.serverId,
                              source.instanceId,
                              source.endpoint,
                              fingerprint,
                              event.toolName,
                          ],
                      )
                    : undefined;
                const owner = dispatch?.rows[0];
                if (replay && owner?.tenant_id !== replay.tenantId)
                    throw new Error("Quarantine event owner mismatch.");
                if (!owner || !event) {
                    await db.query(
                        `INSERT INTO assistant.mcp_audit_event_quarantine(source_id, sequence, event_id, reason, digest)
                            VALUES ($1,$2,$3,$4,$5)`,
                        [
                            source.instanceId,
                            last,
                            eventId.success ? eventId.data.eventId : null,
                            event ? "UNLINKED_DISPATCH" : "INVALID_EVENT",
                            digest,
                        ],
                    );
                    continue;
                }
                // 命中敏感策略时仅隐藏快照，事件摘要继续入库。
                let protectedEvent = event;
                try {
                    if (event.policySnapshot) assertSensitiveInputSafe(event.policySnapshot);
                } catch (error) {
                    if (!(error instanceof SensitiveDataError)) throw error;
                    protectedEvent = {
                        ...event,
                        snapshotStatus: "redacted",
                        policySnapshot: undefined,
                    };
                }
                await db.query(
                    `INSERT INTO assistant.mcp_protection_audit_events
                        (source_id,event_id,sequence,server_id,source_name,tenant_id,owner_id,session_id,run_id,occurred_at,event,digest)
                        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
                    [
                        source.instanceId,
                        event.eventId,
                        last,
                        server.serverId,
                        server.name ?? server.serverId,
                        owner.tenant_id,
                        owner.owner_id,
                        owner.session_id,
                        owner.run_id,
                        event.occurredAt,
                        protectedEvent,
                        digest,
                    ],
                );
            }
            if (last !== page.nextSequence) throw new Error("MCP audit cursor mismatch.");
            if (replay) {
                await db.query(
                    "DELETE FROM assistant.mcp_audit_event_quarantine WHERE source_id=$1 AND event_id=$2",
                    [source.instanceId, replay.eventId],
                );
                await db.query("COMMIT");
                return;
            }
            await db.query(
                `UPDATE assistant.mcp_audit_sync_state SET
                    cursor=$2, synced_at=NOW(), last_error=NULL, pending_count=$3, oldest_pending_at=$4
                    WHERE source_id=$1`,
                [
                    source.instanceId,
                    last,
                    page.backlog?.count ?? null,
                    page.backlog?.oldestAt ?? null,
                ],
            );
            await db.query("COMMIT");
        } catch (error) {
            await db.query("ROLLBACK");
            throw error;
        } finally {
            db.release();
        }
    }

    /** 平台租户内游标查询，历史不依赖 MCP 在线或个人业务票证。 */
    async query(input: Record<string, unknown>, tenantId: string) {
        const parsed = querySchema.safeParse(input);
        const invalid = () => new ServiceError("INVALID_AUDIT_QUERY", "审计查询参数不合法。", 400);
        if (!parsed.success) throw invalid();
        const { serverId, tool, status, limit, before } = parsed.data;
        const scope = createHash("sha256")
            .update(JSON.stringify([tenantId, serverId, tool, status]))
            .digest("hex");
        const cursorSchema = z.tuple([
            z.literal(1),
            z.literal(scope),
            z.string().datetime(),
            z.string().uuid(),
            z.string().uuid(),
        ]);
        let cursor: z.infer<typeof cursorSchema> | undefined;
        if (before) {
            try {
                cursor = cursorSchema.parse(
                    JSON.parse(Buffer.from(before, "base64url").toString("utf8")),
                );
            } catch {
                throw invalid();
            }
        }
        const visible = `FROM assistant.mcp_protection_audit_events WHERE tenant_id=$1
                AND ($2::text IS NULL OR server_id=$2)
                AND ($3::text IS NULL OR event->>'toolName'=$3)
                AND ($4::text IS NULL OR event->>'status'=$4)`;
        const scopeParams = [tenantId, serverId, tool, status];
        const [{ rows }, count] = await Promise.all([
            this.pool.query<ProtectionAuditListRow>(
                `SELECT source_id, event_id, server_id, source_name, occurred_at, event
                ${visible} AND ($5::timestamptz IS NULL OR
                    (occurred_at, source_id, event_id) < ($5::timestamptz, $6::uuid, $7::uuid))
                ORDER BY occurred_at DESC, source_id DESC, event_id DESC LIMIT $8`,
                [...scopeParams, cursor?.[2], cursor?.[3], cursor?.[4], limit + 1],
            ),
            this.pool.query<{ count: string }>(`SELECT count(*) ${visible}`, scopeParams),
        ]);
        const items = rows.slice(0, limit).map((row) => {
            const event = eventSchema.parse(row.event);
            return {
                id: event.eventId,
                timestamp: event.occurredAt,
                tool: event.toolName,
                status: event.status,
                policyDigest: event.policyDigest,
                removed: event.removedCount,
                masked: event.maskedCount,
                snapshotStatus: event.snapshotStatus,
                ...(event.policySnapshot ? { policySnapshot: event.policySnapshot } : {}),
                serverId: row.server_id,
                serverName: row.source_name,
            };
        });
        const lastRow = rows[limit - 1];
        return {
            items,
            total: Number(count.rows[0]?.count ?? 0),
            ...(rows.length > limit && lastRow
                ? {
                      nextCursor: Buffer.from(
                          JSON.stringify([
                              1,
                              scope,
                              lastRow.occurred_at.toISOString(),
                              lastRow.source_id,
                              lastRow.event_id,
                          ]),
                      ).toString("base64url"),
                  }
                : {}),
        };
    }
}
