/** 平台共享模型 registry 与个人模型 registry 的路由；u: 前缀隔离 owner。 */

import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { VerifiedPrincipal } from "@assistant/context";
import type { ModelConfigurationDto, ModelDto } from "@assistant/contracts";
import { ModelService } from "./model-service.js";
import {
    MemoryModelRepository,
    modelConflict,
    type ModelRepository,
    type ModelState,
} from "./model-repository.js";
import { ServiceError } from "../../shared/errors.js";
import { initializePersonalModelSchema } from "./personal-model-schema.js";

interface Owner {
    tenantId: string;
    userId: string;
}

const ownerKey = (owner: Owner) => JSON.stringify([owner.tenantId, owner.userId]);

const ownerFor = (principal: VerifiedPrincipal): Owner => ({
    tenantId: principal.tenantId,
    userId: principal.id,
});

/** 个人模型 id 在 LangChain/Run 中的全局前缀，避免与平台 id 冲突。 */
const prefixFor = (owner: Owner) =>
    `u:${createHash("sha256").update(ownerKey(owner)).digest("hex").slice(0, 24)}:`;

class PersonalModelRepository implements ModelRepository {
    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly pool: Pool,
        private readonly owner: Owner,
    ) {}

    /** 初始化依赖与当前状态。 */
    async initialize(seed: () => ModelState): Promise<ModelState> {
        const result = await this.pool.query<{ record: ModelState }>(
            "SELECT record FROM assistant.personal_model_configuration WHERE tenant_id=$1 AND user_id=$2",
            [this.owner.tenantId, this.owner.userId],
        );
        return result.rows[0]?.record ?? seed();
    }

    /** 保存当前状态。 */
    async save(state: ModelState, revision: number, principal: VerifiedPrincipal, id: string) {
        if (ownerKey(ownerFor(principal)) !== ownerKey(this.owner))
            throw new ServiceError("FORBIDDEN", "只能修改本人的模型。", 403);
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            const updated =
                revision === 0
                    ? await client.query(
                          `INSERT INTO assistant.personal_model_configuration(tenant_id,user_id,revision,record)
        VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,user_id) DO UPDATE SET revision=EXCLUDED.revision,record=EXCLUDED.record,updated_at=NOW()
        WHERE assistant.personal_model_configuration.revision=$5`,
                          [
                              this.owner.tenantId,
                              this.owner.userId,
                              state.revision,
                              JSON.stringify(state),
                              revision,
                          ],
                      )
                    : await client.query(
                          "UPDATE assistant.personal_model_configuration SET revision=$3,record=$4,updated_at=NOW() WHERE tenant_id=$1 AND user_id=$2 AND revision=$5",
                          [
                              this.owner.tenantId,
                              this.owner.userId,
                              state.revision,
                              JSON.stringify(state),
                              revision,
                          ],
                      );
            if (updated.rowCount !== 1) throw modelConflict();
            await client.query(
                "INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome) VALUES($1,$2,$3,'model.personal.updated',$4,'success')",
                [randomUUID(), principal.id, principal.tenantId, id],
            );
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }
}

/** 部署级共享模型 + 按用户懒加载的个人 ModelService；不授予平台角色。 */
export class ScopedModelService {
    private readonly users = new Map<string, Promise<ModelService>>();

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly platform: ModelService,
        private readonly environment: NodeJS.ProcessEnv,
        private readonly pool?: Pool,
        private readonly probe?: ConstructorParameters<typeof ModelService>[2],
    ) {}

    /** 代理平台 outputTokenLimit 到共享 ModelService。 */
    get outputTokenLimit() {
        return this.platform.outputTokenLimit;
    }

    set outputTokenLimit(value: ModelService["outputTokenLimit"]) {
        this.platform.outputTokenLimit = value;
    }

    get acquireTest() {
        return this.platform.acquireTest;
    }

    set acquireTest(value: ModelService["acquireTest"]) {
        this.platform.acquireTest = value;
    }

    get usageForTest() {
        return this.platform.usageForTest;
    }

    set usageForTest(value: ModelService["usageForTest"]) {
        this.platform.usageForTest = value;
    }

    /** 判断InUse。 */
    get isInUse() {
        return this.platform.isInUse;
    }

    /** 判断InUse。 */
    set isInUse(value: ModelService["isInUse"]) {
        this.platform.isInUse = value;
    }

    /** 初始化依赖与当前状态。 */
    async initialize() {
        await this.platform.initialize();
        if (!this.pool) return;
        await initializePersonalModelSchema(this.pool);
        const owners = await this.pool.query<{ tenant_id: string; user_id: string }>(
            "SELECT tenant_id,user_id FROM assistant.personal_model_configuration",
        );
        for (const owner of owners.rows)
            await this.load({ tenantId: owner.tenant_id, userId: owner.user_id });
    }

    /** 加载当前状态。 */
    private load(owner: Owner): Promise<ModelService> {
        const key = ownerKey(owner);
        const cached = this.users.get(key);
        if (cached) return cached;
        if (this.users.size >= 1000)
            throw new ServiceError(
                "MODEL_REGISTRY_LIMIT",
                "当前部署个人模型注册表数量已达上限。",
                409,
            );
        const loading = (async () => {
            const service = new ModelService(
                this.pool
                    ? new PersonalModelRepository(this.pool, owner)
                    : new MemoryModelRepository(),
                this.environment,
                this.probe,
                owner,
                this.platform.providers,
            );
            // Personal provider credentials do not consume platform admission or Token budgets.
            service.usageForTest = (model, principal) => {
                const collector = this.platform.usageForTest?.(
                    { ...model, id: prefixFor(owner) + model.id },
                    principal,
                );
                if (!collector)
                    throw new ServiceError(
                        "MODEL_CONFIGURATION_INVALID",
                        "模型测试用量记录未装配。",
                        503,
                    );
                return collector;
            };
            service.isInUse = (id) => this.platform.isInUse(prefixFor(owner) + id);
            await service.initialize();
            this.resolved.set(key, service);
            return service;
        })();
        this.users.set(key, loading);
        void loading.catch(() => {
            if (this.users.get(key) === loading) this.users.delete(key);
        });
        return loading;
    }

    /** 若用户已有个人 registry 缓存则等待其 initialize 完成。 */
    async prepare(principal: VerifiedPrincipal) {
        const existing = this.users.get(ownerKey(ownerFor(principal)));
        if (existing) await existing;
    }

    /** 返回（或懒加载）当前主体的个人 ModelService 实例。 */
    async personalFor(principal: VerifiedPrincipal) {
        return this.load(ownerFor(principal));
    }

    /** initialize/prepare 之后才可选用个人模型；否则 MODEL_UNAVAILABLE。 */
    private ready(principal: VerifiedPrincipal) {
        // initialize/prepare are awaited before every selection entry. Store the resolved registry separately.
        const registry = this.resolved.get(ownerKey(ownerFor(principal)));
        if (!registry) throw new ServiceError("MODEL_UNAVAILABLE", "个人模型尚未准备完成。", 409);
        return registry;
    }
    private readonly resolved = new Map<string, ModelService>();

    /** 列出当前状态。 */
    list(principal: VerifiedPrincipal, management = false): ModelConfigurationDto {
        if (management) return this.platform.list(principal, true);
        const shared = this.platform.list(principal);
        const personal =
            this.resolved.get(ownerKey(ownerFor(principal)))?.list(principal).items ?? [];
        const hasDefault = personal.some((model) => model.isDefault);
        return {
            ...shared,
            items: [
                ...shared.items.map((model) => ({
                    ...model,
                    scope: "platform" as const,
                    ...(hasDefault ? { isDefault: false } : {}),
                })),
                ...personal.map((model) => ({
                    ...model,
                    id: prefixFor(ownerFor(principal)) + model.id,
                    scope: "personal" as const,
                })),
            ],
        };
    }

    /** 按 id 前缀路由到平台或个人 ModelService，并剥离 u: 前缀。 */
    private target(id: string, principal?: VerifiedPrincipal) {
        if (!id.startsWith("u:")) return { service: this.platform, id };
        if (!principal || !id.startsWith(prefixFor(ownerFor(principal))))
            throw new ServiceError("MODEL_UNAVAILABLE", "模型不存在或无权访问。", 404);
        return {
            service: this.ready(principal),
            id: id.slice(prefixFor(ownerFor(principal)).length),
        };
    }

    /** 平台与已载入的个人注册表共用同一已安装供应商状态。 */
    get providers() {
        return this.platform.providers;
    }

    /** 检查包括重启后等待确认在内的持久化 Run。 */
    async providerInUse(provider: string) {
        const ids = this.platform.idsForProvider(provider);
        for (const [key, service] of this.resolved) {
            const [tenantId, userId] = JSON.parse(key) as [string, string];
            for (const id of service.idsForProvider(provider))
                ids.push(prefixFor({ tenantId, userId }) + id);
        }
        for (const id of ids) if (await this.platform.isInUse(id)) return true;
        return false;
    }

    /** 选择当前状态。 */
    select(id?: string, principal?: VerifiedPrincipal) {
        if (!id && principal) id = this.list(principal).items.find((model) => model.isDefault)?.id;
        const target = this.target(id ?? "", principal);
        const record = target.service.select(target.id || undefined, principal);
        return {
            ...record,
            id:
                target.service === this.platform
                    ? record.id
                    : prefixFor(ownerFor(principal!)) + record.id,
        };
    }

    /** 返回带 scope 前缀的 model 版本字符串。 */
    version(id?: string, principal?: VerifiedPrincipal) {
        const record = this.select(id, principal);
        const target = this.target(record.id, principal);
        const version = target.service.version(target.id, principal);
        return record.id + version.slice(version.lastIndexOf("@"));
    }

    /** 解析 id@version 并标注 platform/personal scope。 */
    describeVersion(version: string, principal?: VerifiedPrincipal): ModelDto {
        const index = version.lastIndexOf("@");
        const target = this.target(version.slice(0, index), principal);
        const model = target.service.describeVersion(
            `${target.id}${version.slice(index)}`,
            principal,
        );
        return {
            ...model,
            id: version.slice(0, index),
            scope: target.service === this.platform ? "platform" : "personal",
        };
    }

    /** 按 version 字符串从对应 registry 构建 ChatOpenAI。 */
    modelForVersion(
        version: string,
        principal?: VerifiedPrincipal,
        beforeRequest?: () => Promise<void>,
    ) {
        const index = version.lastIndexOf("@");
        const target = this.target(version.slice(0, index), principal);
        return target.service.modelForVersion(
            `${target.id}${version.slice(index)}`,
            principal,
            beforeRequest,
        );
    }

    /** 通过平台作用域保存供应商凭据。 */
    saveProviderCredential(body: unknown, principal: VerifiedPrincipal) {
        return this.platform.saveProviderCredential(body, principal);
    }

    /** 保存当前状态。 */
    save(body: unknown, principal: VerifiedPrincipal, editId?: string) {
        return this.platform.save(body, principal, editId);
    }

    /** 验证当前状态。 */
    test(id: string, body: unknown, principal: VerifiedPrincipal) {
        return this.platform.test(id, body, principal);
    }
}
