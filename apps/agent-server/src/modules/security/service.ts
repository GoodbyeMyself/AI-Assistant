/** 安全策略、额度预留与运行准入。 */

import type { VerifiedPrincipal } from "@assistant/context";
import {
    securityConfigurationSchema,
    type SecurityConfiguration,
    type SecurityPolicy,
    type SecurityStatus,
    type SecurityBudgetTotals,
} from "@assistant/contracts";
import { ServiceError } from "../../shared/errors.js";
import type { SecurityRepository, SecurityState, BudgetCounter } from "./repository.js";

/** 创建空的预算统计，供后续累计。 */
const totals = (): SecurityBudgetTotals => ({
    actualTokens: 0,
    reservedTokens: 0,
    unknownTokens: 0,
    chargedTokens: 0,
    calls: 0,
    unknownCalls: 0,
});

/** 以租户和用户标识构造隔离键。 */
const identityKey = (tenant: string, user: string) => JSON.stringify([tenant, user]);

/** 以日期、租户和用户标识构造预算键。 */
const budgetKey = (day: string, tenant: string, user: string) =>
    JSON.stringify([day, tenant, user]);

/** 校验平台管理员权限，不满足时拒绝访问。 */
const admin = (p: VerifiedPrincipal) => {
    if (!p.permissionScopes.includes("platform:admin"))
        throw new ServiceError("FORBIDDEN", "需要平台管理员权限。", 403);
};
export class SecurityService {
    currentPolicy: SecurityPolicy = securityConfigurationSchema.parse({ revision: 0, policy: {} })
        .policy;
    private readonly active = new Map<string, number>();
    private activeTotal = 0;
    private readonly starts = new Map<string, number[]>();
    private readonly rejected = new Map<string, number>();

    /** 初始化实例依赖与状态。 */
    constructor(
        readonly repository: SecurityRepository,
        private readonly now = () => Date.now(),
    ) {}

    /** 初始化依赖与当前状态。 */
    async initialize() {
        await this.repository.initialize();
        this.currentPolicy = await this.policy();
    }

    /** 管理员读取安全配置；userOverrides 仅返回当前租户项。 */
    async configuration(principal: VerifiedPrincipal): Promise<SecurityConfiguration> {
        admin(principal);
        return this.repository.read((s) => ({
            ...structuredClone(s.configuration),
            policy: {
                ...structuredClone(s.configuration.policy),
                userOverrides: s.configuration.policy.userOverrides.filter(
                    (v) => v.tenantId === principal.tenantId,
                ),
            },
        }));
    }

    /** 读取持久化中的当前 SecurityPolicy（含并发与 Token 预算）。 */
    policy(): Promise<SecurityPolicy> {
        return this.repository.read((s) => structuredClone(s.configuration.policy));
    }

    /** 保存当前状态。 */
    async save(input: unknown, principal: VerifiedPrincipal): Promise<SecurityConfiguration> {
        admin(principal);
        const parsed = securityConfigurationSchema.safeParse(input);
        if (!parsed.success)
            throw new ServiceError(
                "SECURITY_CONFIGURATION_INVALID",
                "请检查安全配置范围、重复用户与并发设置。",
                400,
            );
        // Audit and CAS are in the same database transaction.
        if (parsed.data.policy.userOverrides.some((v) => v.tenantId !== principal.tenantId))
            throw new ServiceError("FORBIDDEN", "只能设置当前租户的用户覆盖额度。", 403);
        const before = await this.repository.read((s) => structuredClone(s.configuration));
        const after = { revision: parsed.data.revision + 1, policy: parsed.data.policy };
        const saved = await this.repository.transaction(
            (s) => {
                if (s.configuration.revision !== parsed.data.revision)
                    throw new ServiceError(
                        "SECURITY_CONFIGURATION_CONFLICT",
                        "配置已变化，请刷新后重试。",
                        409,
                    );
                after.policy.userOverrides = [
                    ...s.configuration.policy.userOverrides.filter(
                        (v) => v.tenantId !== principal.tenantId,
                    ),
                    ...parsed.data.policy.userOverrides,
                ];
                if (after.policy.userOverrides.length > 200)
                    throw new ServiceError(
                        "SECURITY_CONFIGURATION_INVALID",
                        "部署用户覆盖额度最多 200 项。",
                        400,
                    );
                s.configuration = after;
                return structuredClone(after);
            },
            { principal, before, after },
        );
        this.currentPolicy = structuredClone(saved.policy);
        return {
            ...saved,
            policy: {
                ...saved.policy,
                userOverrides: saved.policy.userOverrides.filter(
                    (v) => v.tenantId === principal.tenantId,
                ),
            },
        };
    }

    /** 按 policy.timezone 计算 UTC 日历日，用于日预算 counter 键。 */
    private day(policy: SecurityPolicy) {
        return new Date(this.now() + (policy.timezone === "Asia/Shanghai" ? 8 * 3600000 : 0))
            .toISOString()
            .slice(0, 10);
    }

    /** 用户级 dailyTokens：优先 tenant+user override，否则租户默认。 */
    private userLimit(policy: SecurityPolicy, principal: VerifiedPrincipal) {
        return (
            policy.userOverrides.find(
                (v) => v.tenantId === principal.tenantId && v.userId === principal.id,
            )?.dailyTokens ?? policy.userDailyTokens
        );
    }

    /** 汇总指定日/租户/用户的 BudgetCounter 字段。 */
    private sum(
        state: SecurityState,
        day: string,
        tenant?: string,
        user?: string,
    ): SecurityBudgetTotals {
        const result = totals();
        for (const c of Object.values(state.counters))
            if (
                c.day === day &&
                (tenant === undefined || c.tenantId === tenant) &&
                (user === undefined || c.userId === user)
            ) {
                for (const k of Object.keys(result) as (keyof SecurityBudgetTotals)[])
                    result[k] += c[k];
            }
        return result;
    }

    /** 拒绝当前状态。 */
    private reject(
        principal: VerifiedPrincipal,
        code: string,
        message: string,
        status = 429,
    ): never {
        const key = identityKey(principal.tenantId, principal.id);
        if (this.rejected.size >= 10000) this.rejected.clear();
        this.rejected.set(key, (this.rejected.get(key) ?? 0) + 1);
        throw new ServiceError(code, message, status);
    }

    /** Run 启动前获取并发 lease 与 policy；release 在 Run 结束或创建失败时调用。 */
    async acquire(
        principal: VerifiedPrincipal,
        modelScope: "platform" | "personal" = "platform",
    ): Promise<{ policy: SecurityPolicy; release: () => void }> {
        const policy = await this.policy();
        const key = identityKey(principal.tenantId, principal.id),
            now = this.now();
        for (const [k, times] of this.starts)
            if ((times.at(-1) ?? 0) <= now - 60000) this.starts.delete(k);
        const times = (this.starts.get(key) ?? []).filter((t) => t > now - 60000);
        // 管理员暂停只控制平台模型，两类对话仍共享频率与并发计数。
        if (modelScope === "platform" && policy.paused)
            this.reject(principal, "MODEL_CALLS_PAUSED", "管理员已暂停新的模型调用。", 503);
        if (times.length >= policy.runsPerMinute)
            this.reject(principal, "RUN_RATE_LIMITED", "运行请求过于频繁，请在一分钟后重试。");
        if (
            (this.active.get(key) ?? 0) >= policy.userConcurrency ||
            this.activeTotal >= policy.platformConcurrency
        )
            this.reject(
                principal,
                "RUN_CONCURRENCY_LIMITED",
                "当前运行数已达上限，请等待完成或取消已有运行。",
            );
        if (this.starts.size >= 10000 && !this.starts.has(key))
            this.reject(principal, "RUN_RATE_LIMITED", "平台请求繁忙，请稍后重试。");
        this.starts.set(key, [...times, now]);
        this.active.set(key, (this.active.get(key) ?? 0) + 1);
        this.activeTotal++;
        let released = false;
        return {
            policy,
            release: () => {
                if (released) return;
                released = true;
                const count = (this.active.get(key) ?? 1) - 1;
                if (count) this.active.set(key, count);
                else this.active.delete(key);
                this.activeTotal--;
            },
        };
    }

    /** 预留当前状态。 */
    async reserve(
        id: string,
        principal: VerifiedPrincipal,
        inputBytes: number,
        outputTokens: number,
    ): Promise<void> {
        await this.repository.transaction((s) => {
            if (s.reservations[id]) return;
            const p = s.configuration.policy,
                day = this.day(p);
            if (p.paused)
                this.reject(principal, "MODEL_CALLS_PAUSED", "管理员已暂停后续模型调用。", 503);
            if (!Number.isSafeInteger(inputBytes) || inputBytes < 0 || inputBytes > p.maxInputBytes)
                this.reject(
                    principal,
                    "MODEL_INPUT_LIMITED",
                    "模型输入超出安全大小限制，请缩小上下文或查询范围。",
                    413,
                );
            if (
                !Number.isSafeInteger(outputTokens) ||
                outputTokens < 1 ||
                outputTokens > p.maxOutputTokens
            )
                this.reject(
                    principal,
                    "MODEL_OUTPUT_LIMITED",
                    "模型输出上限超过当前安全配置，请重新发起运行。",
                    409,
                );
            // Conservative protection units: serialized UTF-8 bytes + output ceiling + framing allowance.
            // This is NOT supplier Token usage and is not advertised as an exact billing bound.
            const amount = inputBytes + outputTokens + 4096;
            const scopes: [SecurityBudgetTotals, number][] = [
                [this.sum(s, day, principal.tenantId, principal.id), this.userLimit(p, principal)],
                [this.sum(s, day, principal.tenantId), p.tenantDailyTokens],
                [this.sum(s, day), p.platformDailyTokens],
            ];
            if (scopes.some(([used, limit]) => used.chargedTokens + amount > limit))
                this.reject(
                    principal,
                    "TOKEN_BUDGET_EXCEEDED",
                    "今日安全额度不足，已阻止本次模型调用。请联系管理员或等待次日额度恢复。",
                );
            const key = budgetKey(day, principal.tenantId, principal.id);
            const oldest = new Date(this.now() - 8 * 86400000).toISOString().slice(0, 10);
            const liveKeys = new Set(Object.values(s.reservations).map((r) => r.key));
            for (const [k, c] of Object.entries(s.counters))
                if (c.day < oldest && !liveKeys.has(k)) delete s.counters[k];
            if (!s.counters[key] && Object.keys(s.counters).length >= 10000)
                this.reject(
                    principal,
                    "SECURITY_CAPACITY_EXCEEDED",
                    "安全账本容量已达上限，请联系管理员。",
                    503,
                );
            const c: BudgetCounter = (s.counters[key] ??= {
                ...totals(),
                day,
                tenantId: principal.tenantId,
                userId: principal.id,
            });
            c.reservedTokens += amount;
            c.chargedTokens += amount;
            c.calls++;
            s.reservations[id] = { key, amount };
        });
    }

    /** 结算当前状态。 */
    settle(id: string, actual?: number): Promise<void> {
        return this.repository.transaction((s) => {
            const r = s.reservations[id];
            if (!r) return;
            const c = s.counters[r.key];
            if (!c) throw new Error("Missing reservation counter.");
            c.reservedTokens -= r.amount;
            if (actual === undefined) {
                c.unknownTokens += r.amount;
                c.unknownCalls++;
            } else {
                if (!Number.isSafeInteger(actual) || actual < 0)
                    throw new Error("Invalid actual usage.");
                c.actualTokens += actual;
                c.chargedTokens += actual - r.amount;
            }
            delete s.reservations[id];
        });
    }

    /** 返回当前用户（及管理员可见的平台/租户）Token 预算与告警文案。 */
    async status(principal: VerifiedPrincipal): Promise<SecurityStatus> {
        return this.repository.read((s) => {
            const p = s.configuration.policy,
                day = this.day(p);

            /** 在 counter 汇总上附加 limit 与 remaining 字段。 */
            const scope = (t: SecurityBudgetTotals, limit: number) => ({
                ...t,
                limit,
                remaining: Math.max(0, limit - t.chargedTokens),
            });
            const user = scope(
                this.sum(s, day, principal.tenantId, principal.id),
                this.userLimit(p, principal),
            );
            const tenant = scope(this.sum(s, day, principal.tenantId), p.tenantDailyTokens);
            const platform = scope(this.sum(s, day), p.platformDailyTokens);
            const isAdmin = principal.permissionScopes.includes("platform:admin");
            const rejectedRequests =
                this.rejected.get(identityKey(principal.tenantId, principal.id)) ?? 0;
            const quotaAlert = (isAdmin ? [user, tenant, platform] : [user]).some(
                (v) => v.chargedTokens >= (v.limit * p.alertPercent) / 100,
            );
            const alerts = [
                ...(quotaAlert ? ["今日安全额度已达到告警阈值。"] : []),
                ...((isAdmin ? platform : user).unknownCalls > 0
                    ? ["存在供应商未报告用量的调用，已保守占额。"]
                    : []),
                ...(rejectedRequests >= p.rejectionAlertThreshold
                    ? ["当前用户被拦截的请求较多，请检查重复提交或异常请求。"]
                    : []),
            ];
            return {
                day,
                timezone: p.timezone,
                paused: p.paused,
                user,
                ...(isAdmin ? { tenant, platform, activePlatformRuns: this.activeTotal } : {}),
                activeUserRuns: this.active.get(identityKey(principal.tenantId, principal.id)) ?? 0,
                rejectedRequests,
                alert: alerts.length > 0,
                alerts,
            };
        });
    }
}
