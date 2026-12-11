/** 供应商制品目录、部署级注册表、事务审计与模型使用租约。 */
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import type { VerifiedPrincipal } from "@assistant/context";
import type { ModelProvidersDto, ModelProviderDto } from "@assistant/contracts";
import { ServiceError } from "../../shared/errors.js";
import {
    providerIdSchema,
    readProviderTrust,
    scanProviderPackages,
    verifyProviderPackage,
    type ProviderManifest,
} from "./provider-package.js";

const changeSchema = z.discriminatedUnion("action", [
    z.strictObject({
        action: z.enum(["install", "upgrade"]),
        id: providerIdSchema,
        revision: z.number().int().nonnegative(),
        digest: z.string().regex(/^[a-f0-9]{64}$/),
    }),
    z.strictObject({
        action: z.literal("uninstall"),
        id: providerIdSchema,
        revision: z.number().int().nonnegative(),
        digest: z.string().regex(/^[a-f0-9]{64}$/),
    }),
]);

type Installed = { encoded: string; generation: number };
type EndpointBinding = Pick<ProviderManifest, "id" | "regions">;
type RegistryState = { revision: number; items: Installed[]; retired?: EndpointBinding[] };
type VerifiedPackage = ReturnType<typeof verifyProviderPackage>;
type ActiveProvider = VerifiedPackage & { generation: number };

/** 按主版本、次版本和修订版本比较独立制品。 */
function compareVersion(a: string, b: string) {
    const previous = b.split(".").map(Number);
    return a
        .split(".")
        .map(Number)
        .reduce((order, part, index) => order || part - previous[index]!, 0);
}

/** 生命周期变更只接受平台管理员。 */
function requireAdmin(principal: VerifiedPrincipal) {
    if (!principal.permissionScopes.includes("platform:admin"))
        throw new ServiceError("FORBIDDEN", "仅平台管理员可以管理供应商插件。", 403);
}

/** 将验证后的清单投影为安全元数据。 */
function describe(pkg: VerifiedPackage): ModelProviderDto {
    const { id, version, name, description, regions, iconPng, models } = pkg.manifest;
    return {
        id,
        version,
        name,
        regions,
        digest: pkg.digest,
        ...(description ? { description } : {}),
        ...(iconPng ? { iconPng } : {}),
        ...(models ? { models } : {}),
    };
}

export class ModelProviderRegistry {
    private readonly directory: string | undefined;
    private readonly trust: ReturnType<typeof readProviderTrust>;
    private readonly active = new Map<string, ActiveProvider>();
    private readonly retired = new Map<string, EndpointBinding>();
    private readonly users = new Map<string, number>();
    private changing = false;
    private changingId: string | undefined;
    private revision = 0;

    /** 从部署配置取得本地目录和信任根。 */
    constructor(
        environment: NodeJS.ProcessEnv,
        private readonly pool?: Pool,
    ) {
        this.directory = environment["MODEL_PROVIDER_CATALOG_DIR"]?.trim() || undefined;
        this.trust = readProviderTrust(environment["MODEL_PROVIDER_TRUST"]);
    }

    /** 从独立注册表恢复已安装制品，再次验证当前信任配置。 */
    async initialize() {
        if (!this.pool) return;
        await this.pool.query(`CREATE TABLE IF NOT EXISTS assistant.model_provider_registry (
            id text PRIMARY KEY CHECK(id='deployment'), revision integer NOT NULL, record jsonb NOT NULL
        )`);
        await this.pool.query(`INSERT INTO assistant.model_provider_registry(id,revision,record)
            VALUES('deployment',0,'{"revision":0,"items":[]}'::jsonb) ON CONFLICT DO NOTHING`);
        const result = await this.pool.query<{ record: RegistryState }>(
            "SELECT record FROM assistant.model_provider_registry WHERE id='deployment'",
        );
        const state = result.rows[0]!.record;
        for (const item of state.items) {
            const pkg = verifyProviderPackage(Buffer.from(item.encoded, "base64"), this.trust);
            this.active.set(pkg.manifest.id, { ...pkg, generation: item.generation });
        }
        for (const binding of state.retired ?? []) this.retired.set(binding.id, binding);
        this.revision = state.revision;
    }

    /** 仅在供应商和原配置地域都可用时返回运行配置。 */
    resolve(id: string, region: string) {
        const provider = this.active.get(id);
        const endpoint = provider?.manifest.regions.find((candidate) => candidate.id === region);
        return provider && endpoint ? { provider, endpoint } : undefined;
    }

    /** 活跃调用持有租约，防止生命周期变更与请求跨越同一版本边界。 */
    acquire(id: string) {
        if (this.changingId === id)
            throw new ServiceError(
                "MODEL_PROVIDER_CHANGING",
                "模型供应商正在变更，请稍后重试。",
                409,
            );
        this.users.set(id, (this.users.get(id) ?? 0) + 1);
        return () => {
            const remaining = (this.users.get(id) ?? 1) - 1;
            if (remaining) this.users.set(id, remaining);
            else this.users.delete(id);
        };
    }

    /** 普通用户只读取已安装供应商，目录制品仅供平台管理员管理。 */
    async list(principal: VerifiedPrincipal): Promise<ModelProvidersDto> {
        const admin = principal.permissionScopes.includes("platform:admin");
        const packages = admin ? await scanProviderPackages(this.directory, this.trust) : [];
        return {
            revision: this.revision,
            installed: [...this.active.values()].map(describe),
            available: packages
                .sort((a, b) => compareVersion(b.manifest.version, a.manifest.version))
                .filter((pkg) => {
                    const installed = this.active.get(pkg.manifest.id);
                    return (
                        !installed ||
                        compareVersion(pkg.manifest.version, installed.manifest.version) > 0
                    );
                })
                .map(describe),
        };
    }

    /** 按预期摘要和修订号应用单次生命周期变更。 */
    async change(
        body: unknown,
        principal: VerifiedPrincipal,
        inUse: (provider: string) => Promise<boolean>,
    ): Promise<void> {
        requireAdmin(principal);
        const parsed = changeSchema.safeParse(body);
        if (!parsed.success) throw new ServiceError("INVALID_INPUT", "模型包管理参数无效。", 400);
        const { action, id, digest, revision } = parsed.data;
        if (this.changing || revision !== this.revision)
            throw new ServiceError(
                "MODEL_PROVIDER_CONFLICT",
                "供应商插件目录已变化，请刷新后重试。",
                409,
            );
        this.changing = true;
        this.changingId = id;
        try {
            const current = this.active.get(id);
            const next = new Map(this.active);
            const retired = new Map(this.retired);
            if (action !== "install" && (this.users.has(id) || (await inUse(id))))
                throw new ServiceError(
                    "MODEL_PROVIDER_IN_USE",
                    "供应商存在运行中或等待确认的任务。",
                    409,
                );
            if (action === "uninstall") {
                if (current?.digest !== digest)
                    throw new ServiceError("MODEL_PROVIDER_CONFLICT", "已安装版本已变化。", 409);
                next.delete(id);
                retired.set(id, { id, regions: current.manifest.regions });
            } else {
                const pkg = (await scanProviderPackages(this.directory, this.trust)).find(
                    (candidate) => candidate.digest === digest && candidate.manifest.id === id,
                );
                if (!pkg)
                    throw new ServiceError(
                        "MODEL_PACKAGE_UNAVAILABLE",
                        "指定模型包已不可用。",
                        409,
                    );
                if (
                    action === "install"
                        ? current
                        : !current ||
                          compareVersion(pkg.manifest.version, current.manifest.version) <= 0
                )
                    throw new ServiceError(
                        "MODEL_PROVIDER_CONFLICT",
                        "供应商状态或版本不允许本次变更。",
                        409,
                    );
                // 保留停用前的地域绑定，重装也不得把原配置密钥导向新地址。
                const binding = current?.manifest ?? retired.get(id);
                if (
                    binding?.regions.some(
                        ({ id, baseURL }) =>
                            !pkg.manifest.regions.some(
                                (region) => region.id === id && region.baseURL === baseURL,
                            ),
                    )
                )
                    throw new ServiceError(
                        "MODEL_PROVIDER_ENDPOINT_CHANGED",
                        "安装版本必须保留原有地域和端点。",
                        409,
                    );
                retired.delete(id);
                next.set(id, { ...pkg, generation: revision + 1 });
            }
            await this.persist(
                {
                    revision: revision + 1,
                    items: [...next.values()].map(({ encoded, generation }) => ({
                        encoded,
                        generation,
                    })),
                    retired: [...retired.values()],
                },
                principal,
                action,
                id,
            );
            this.retired.clear();
            for (const [key, value] of retired) this.retired.set(key, value);
            this.active.clear();
            for (const [key, value] of next) this.active.set(key, value);
            this.revision = revision + 1;
        } finally {
            this.changingId = undefined;
            this.changing = false;
        }
    }

    /** 在同一事务提交注册表和审计记录，版本冲突时回滚。 */
    private async persist(
        state: RegistryState,
        principal: VerifiedPrincipal,
        action: string,
        id: string,
    ) {
        if (!this.pool) return;
        const db = await this.pool.connect();
        try {
            await db.query("BEGIN");
            const updated = await db.query(
                "UPDATE assistant.model_provider_registry SET revision=$1, record=$2 WHERE id='deployment' AND revision=$3",
                [state.revision, JSON.stringify(state), this.revision],
            );
            if (updated.rowCount !== 1)
                throw new ServiceError("MODEL_PROVIDER_CONFLICT", "供应商插件注册表已变化。", 409);
            await db.query(
                `INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome)
                VALUES($1,$2,$3,$4,$5,'success')`,
                [randomUUID(), principal.id, principal.tenantId, "model.provider." + action, id],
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
