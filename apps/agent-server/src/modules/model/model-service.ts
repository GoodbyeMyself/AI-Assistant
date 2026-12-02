/** 平台与个人模型的配置持久化、密钥加解密及连接探测。 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { UsageCollector } from "../usage/usage-collector.js";
import { ChatOpenAI } from "@langchain/openai";
import type { VerifiedPrincipal } from "@assistant/context";
import type { ModelConfigurationDto, ModelDto } from "@assistant/contracts";
import { z } from "zod";
import { ModelProviderRegistry } from "./provider-registry.js";
import { providerIdSchema, providerModelIdSchema } from "./provider-package.js";
import { ServiceError } from "../../shared/errors.js";
import {
    modelConflict,
    type ModelRecord,
    type ModelRepository,
    type ModelState,
} from "./model-repository.js";

const apiKeySchema = z
    .string()
    .trim()
    .min(1)
    .max(1024)
    .regex(/^[\x21-\x7e]+$/);
const providerCredentialSchema = z.strictObject({
    revision: z.number().int().nonnegative(),
    provider: providerIdSchema,
    region: providerIdSchema,
    name: z.string().trim().max(80),
    apiKey: apiKeySchema,
});
const schema = z
    .object({
        revision: z.number().int().nonnegative(),
        id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
        name: z.string().trim().min(1).max(80),
        provider: providerIdSchema,
        model: providerModelIdSchema,
        region: providerIdSchema,
        apiKey: apiKeySchema.optional(),
        enabled: z.boolean(),
        isDefault: z.boolean(),
        maxTokens: z.number().int().min(128).max(32768),
        autoCompactTokenLimit: z.number().int().min(1_024).max(10_000_000).optional(),
        temperature: z.number().min(0).max(2),
    })
    .strict();

const invalid = (message: string) => new ServiceError("MODEL_CONFIGURATION_INVALID", message, 400);

/** 校验平台管理员权限，不满足时拒绝访问。 */
function admin(principal: VerifiedPrincipal): void {
    if (!principal.permissionScopes.includes("platform:admin"))
        throw new ServiceError("FORBIDDEN", "需要平台管理员权限。", 403);
}

/** 使用模型标识允许字符集之外的前缀隔离供应商级 AAD。 */
const providerCredentialId = (provider: string, region: string) =>
    JSON.stringify(["provider-key", provider, region]);

/** 模型 API Key 使用 AES-256-GCM 加密，AAD 绑定 credentialScope 以防密文挪用到其他模型。 */
export class ModelService {
    private state!: ModelState;
    outputTokenLimit: (() => number) | undefined;
    acquireTest: ((principal: VerifiedPrincipal) => Promise<() => void>) | undefined;
    usageForTest: ((model: ModelDto, principal: VerifiedPrincipal) => UsageCollector) | undefined;
    isInUse: (id: string) => boolean | Promise<boolean> = () => false;
    private readonly key: Buffer;
    private readonly testing = new Set<string>();
    private readonly testedAt = new Map<string, number>();

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly repository: ModelRepository,
        environment: NodeJS.ProcessEnv,
        private readonly probe: (
            model: ChatOpenAI,
            usage?: UsageCollector,
        ) => Promise<void> = async (model, usage) => {
            const output = await model
                .bindTools(
                    [
                        {
                            name: "connection_check",
                            description: "返回本次模型连接检测结果，不访问业务数据。",
                            schema: {
                                type: "object",
                                properties: { ok: { type: "boolean" } },
                                required: ["ok"],
                            },
                        },
                    ],
                    { tool_choice: "connection_check" },
                )
                .invoke("调用 connection_check，参数 ok=true。不要使用任何业务数据。", {
                    signal: AbortSignal.timeout(15000),
                    ...(usage ? { callbacks: [usage] } : {}),
                });
            if (
                !output.tool_calls?.some(
                    (call) => call.name === "connection_check" && call.args["ok"] === true,
                )
            )
                throw new Error("Tool calling unavailable");
        },
        private readonly owner?: { tenantId: string; userId: string },
        readonly providers = new ModelProviderRegistry(environment),
    ) {
        const value = environment["MODEL_ENCRYPTION_KEY"] ?? "";
        if (!/^[a-fA-F0-9]{64}$/.test(value))
            throw new Error(
                "MODEL_ENCRYPTION_KEY must contain 32 random bytes encoded as 64 hexadecimal characters.",
            );
        this.key = Buffer.from(value, "hex");
    }

    /** 个人模型实例限定 owner；management 操作需平台管理员。 */
    private authorize(principal?: VerifiedPrincipal, management = false) {
        if (this.owner) {
            if (
                !principal ||
                principal.tenantId !== this.owner.tenantId ||
                principal.id !== this.owner.userId
            )
                throw new ServiceError("FORBIDDEN", "只能访问本人的个人模型。", 403);
        } else if (management) {
            if (!principal) throw new ServiceError("FORBIDDEN", "需要已认证的平台管理员。", 403);
            admin(principal);
        }
    }

    /** Run 前校验调用方有权使用本 ModelService 实例。 */
    prepare(principal: VerifiedPrincipal): Promise<void> {
        this.authorize(principal);
        return Promise.resolve();
    }

    /** 加密 AAD：个人模型绑定 tenant/user/id，共享 registry 仅绑定 model id。 */
    private credentialScope(id: string) {
        return this.owner
            ? JSON.stringify(["personal-model", this.owner.tenantId, this.owner.userId, id])
            : id;
    }

    /** 加密当前状态。 */
    private encrypt(id: string, value: string): string {
        const iv = randomBytes(12),
            cipher = createCipheriv("aes-256-gcm", this.key, iv);
        cipher.setAAD(Buffer.from(this.credentialScope(id)));
        const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
        return [iv, cipher.getAuthTag(), data].map((v) => v.toString("base64")).join(".");
    }

    /** 解密当前状态。 */
    private decrypt(id: string, encryptedKey: string): string {
        try {
            const [iv, tag, data] = encryptedKey.split(".").map((v) => Buffer.from(v, "base64"));
            if (!iv || !tag || !data) throw new Error("Invalid encrypted key");
            const decipher = createDecipheriv("aes-256-gcm", this.key, iv);
            decipher.setAAD(Buffer.from(this.credentialScope(id)));
            decipher.setAuthTag(tag);
            return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
        } catch {
            throw new ServiceError(
                "MODEL_CREDENTIAL_UNAVAILABLE",
                "模型密钥无法解密，请检查部署加密主密钥。",
                503,
            );
        }
    }

    /** 初始化依赖与当前状态。 */
    async initialize(): Promise<void> {
        this.state = await this.repository.initialize(() => ({ revision: 0, items: [] }));
        // Fail closed at boot for an incorrect master key, without contacting any model service.
        for (const credential of this.state.credentials ?? []) {
            this.decrypt(
                providerCredentialId(credential.provider, credential.region),
                credential.encryptedKey,
            );
        }
        for (const item of this.state.items) {
            if (item.encryptedKey) this.decrypt(item.id, item.encryptedKey);
            else if (!this.providerCredential(item.provider, item.region))
                throw this.missingCredential();
        }
    }

    /** 查询当前作用域的供应商地域凭据，不向其他作用域回退。 */
    private providerCredential(provider: string, region: string) {
        return this.state.credentials?.find(
            (item) => item.provider === provider && item.region === region,
        );
    }

    /** 供应商凭据不可用的统一错误。 */
    private missingCredential() {
        return new ServiceError(
            "MODEL_CREDENTIAL_UNAVAILABLE",
            "请先配置此供应商地域的 API 密钥。",
            409,
        );
    }

    /** 对外只返回密钥状态与来源。 */
    private describe({ encryptedKey, ...record }: ModelRecord): ModelDto {
        const keySource = encryptedKey
            ? "model"
            : this.providerCredential(record.provider, record.region)
              ? "provider"
              : undefined;
        return {
            ...record,
            keyConfigured: Boolean(keySource),
            ...(keySource ? { keySource } : {}),
        };
    }

    /** 独立保存供应商地域密钥；轮换同步更新引用该凭据的模型版本。 */
    async saveProviderCredential(
        body: unknown,
        principal: VerifiedPrincipal,
    ): Promise<ModelConfigurationDto> {
        this.authorize(principal, true);
        const result = providerCredentialSchema.safeParse(body);
        if (!result.success) throw invalid("请检查凭据名称、供应商地域和 API Key。");
        const { provider, region, name, apiKey, revision } = result.data;
        if (revision !== this.state.revision) throw modelConflict();

        const release = this.providers.acquire(provider);
        try {
            const selected = this.providers.resolve(provider, region);
            if (!selected) throw invalid("请选择已安装的供应商和它支持的地域。");
            const affected = new Set(
                this.state.items
                    .filter(
                        (item) =>
                            item.provider === provider &&
                            item.region === region &&
                            !item.encryptedKey,
                    )
                    .map(({ id }) => id),
            );
            for (const id of affected) {
                // 原模型绑定在执行结束前继续使用原凭据。
                if (this.testing.has(id) || (await this.isInUse(id))) {
                    throw new ServiceError(
                        "MODEL_IN_USE",
                        "此凭据关联的模型正在使用，请稍后重试。",
                        409,
                    );
                }
            }
            if (revision !== this.state.revision) throw modelConflict();
            const credentialId = providerCredentialId(provider, region);
            const state: ModelState = {
                revision: revision + 1,
                items: this.state.items.map((item) =>
                    affected.has(item.id) ? { ...item, version: item.version + 1 } : item,
                ),
                credentials: [
                    ...(this.state.credentials ?? []).filter(
                        (item) => item.provider !== provider || item.region !== region,
                    ),
                    {
                        provider,
                        region,
                        name: name || selected.provider.manifest.name,
                        encryptedKey: this.encrypt(credentialId, apiKey),
                    },
                ],
            };
            await this.repository.save(state, revision, principal, credentialId);
            this.state = state;
            return this.list(principal, true);
        } finally {
            release();
        }
    }

    /** 列出当前状态。 */
    list(principal: VerifiedPrincipal, management = false): ModelConfigurationDto {
        this.authorize(principal, management);
        return {
            revision: this.state.revision,
            ...(management && this.state.credentials
                ? {
                      credentials: this.state.credentials.map(({ provider, region, name }) => ({
                          provider,
                          region,
                          name,
                      })),
                  }
                : {}),
            items: this.state.items.flatMap((model) => {
                const providerAvailable =
                    this.providers.resolve(model.provider, model.region) !== undefined;
                return management || (model.enabled && providerAvailable)
                    ? [{ ...this.describe(model), providerAvailable }]
                    : [];
            }),
        };
    }

    /** 选择当前状态。 */
    select(id?: string, principal?: VerifiedPrincipal): ModelRecord {
        this.authorize(principal);
        const record = id
            ? this.state.items.find((m) => m.id === id)
            : this.state.items.find((m) => m.isDefault && m.enabled);
        if (!record?.enabled || !this.providers.resolve(record.provider, record.region))
            throw new ServiceError(
                "MODEL_UNAVAILABLE",
                "所选模型未启用或尚未配置，请选择可用模型。",
                409,
            );
        return record;
    }

    /** 返回指定或默认模型的配置版本标识（id@version），供 Run 绑定与变更检测。 */
    version(id?: string, principal?: VerifiedPrincipal): string {
        const m = this.select(id, principal);
        return this.versionOf(m)!;
    }

    /** 将配置版本和已激活供应商代次一起绑定；卸载后重装也会变更代次。 */
    private versionOf(record: ModelRecord) {
        const active = this.providers.resolve(record.provider, record.region);
        return active ? `${record.id}@${record.version}~${active.provider.generation}` : undefined;
    }

    /** 返回当前注册表中依赖指定供应商的模型标识。 */
    idsForProvider(provider: string) {
        return this.state.items
            .filter((record) => record.provider === provider)
            .map(({ id }) => id);
    }

    /** 按 Run 记录的 version 字符串解析模型 DTO（不含密钥）。 */
    describeVersion(version: string, principal?: VerifiedPrincipal): ModelDto {
        this.authorize(principal);
        const record = this.state.items.find((m) => this.versionOf(m) === version);
        if (!record)
            throw new ServiceError("MODEL_CONFIGURATION_CHANGED", "模型配置版本已变化。", 409);
        return this.describe(record);
    }

    /** 按 version 字符串实例化 ChatOpenAI；配置变化或未启用时拒绝服务 Run。 */
    modelForVersion(
        version: string,
        principal?: VerifiedPrincipal,
        beforeRequest?: () => Promise<void>,
    ): ChatOpenAI {
        this.authorize(principal);
        const record = this.state.items.find((m) => this.versionOf(m) === version);
        if (!record?.enabled)
            throw new ServiceError(
                "MODEL_CONFIGURATION_CHANGED",
                "模型配置已变化或停用，请重新发起请求；待确认操作不能使用新配置恢复。",
                409,
            );
        return this.client(record, beforeRequest);
    }

    /** 用已安装清单选择端点和参数，平台保留密钥、准入与调用限制。 */
    private client(record: ModelRecord, beforeRequest?: () => Promise<void>): ChatOpenAI {
        const selected = this.providers.resolve(record.provider, record.region);
        if (!selected)
            throw new ServiceError("MODEL_PROVIDER_UNAVAILABLE", "模型供应商或地域未安装。", 409);
        const shared = record.encryptedKey
            ? undefined
            : this.providerCredential(record.provider, record.region);
        const encryptedKey = record.encryptedKey ?? shared?.encryptedKey;
        if (!encryptedKey) throw this.missingCredential();
        return new ChatOpenAI({
            apiKey: this.decrypt(
                shared ? providerCredentialId(shared.provider, shared.region) : record.id,
                encryptedKey,
            ),
            model: record.model,
            temperature: record.temperature,
            maxTokens: Math.min(record.maxTokens, this.outputTokenLimit?.() ?? record.maxTokens),
            maxRetries: 0,
            timeout: 30000,
            streamUsage: true,
            configuration: {
                baseURL: selected.endpoint.baseURL,
                fetchOptions: { redirect: "error" },
                ...(beforeRequest
                    ? {
                          fetch: async (...[input, init]: Parameters<typeof fetch>) => {
                              init?.signal?.throwIfAborted();
                              await beforeRequest();
                              init?.signal?.throwIfAborted();
                              return globalThis.fetch(input, init);
                          },
                      }
                    : {}),
            },
            modelKwargs: selected.provider.manifest.parameters,
        });
    }

    /** 保存当前状态。 */
    async save(
        body: unknown,
        principal: VerifiedPrincipal,
        editId?: string,
    ): Promise<ModelConfigurationDto> {
        this.authorize(principal, true);
        const parsed = schema.safeParse(body);
        if (!parsed.success) throw invalid("请检查模型名称、密钥和调用参数。");
        const { revision, apiKey, ...input } = parsed.data;
        if (this.owner && input.id.length > 37) throw invalid("个人模型标识最多 37 个字符。");
        if (revision !== this.state.revision) throw modelConflict();
        const old = this.state.items.find((m) => m.id === input.id);
        const releases: Array<() => void> = [];
        try {
            // 保存过程中锁定新旧供应商，防止停用检查与配置提交交叉。
            releases.push(this.providers.acquire(input.provider));
            if (old && old.provider !== input.provider)
                releases.push(this.providers.acquire(old.provider));
            if (!this.providers.resolve(input.provider, input.region))
                throw invalid("请选择已安装的供应商和它支持的地域。");
            return await this.saveRecord(input, apiKey, revision, principal, editId, old);
        } finally {
            for (const release of releases) release();
        }
    }

    /** 保存校验后的配置，保持原配置修订及密钥安全约束。 */
    private async saveRecord(
        input: Omit<z.infer<typeof schema>, "revision" | "apiKey">,
        apiKey: string | undefined,
        revision: number,
        principal: VerifiedPrincipal,
        editId: string | undefined,
        old: ModelRecord | undefined,
    ) {
        if (old && (await this.isInUse(input.id)))
            throw new ServiceError(
                "MODEL_IN_USE",
                "此模型正在执行或等待二次确认，请完成或取消操作后再编辑配置。",
                409,
            );
        if (revision !== this.state.revision) throw modelConflict();
        if (editId ? editId !== input.id || !old : old !== undefined)
            throw invalid("模型标识不存在或已被使用。");
        if (!old && this.state.items.length >= 50) throw invalid("最多配置 50 个模型。");
        const sameTarget = old?.provider === input.provider && old.region === input.region;
        const encryptedKey = apiKey
            ? this.encrypt(input.id, apiKey)
            : sameTarget
              ? old.encryptedKey
              : undefined;
        if (!encryptedKey && !this.providerCredential(input.provider, input.region))
            throw invalid("请先配置此供应商地域的 API 密钥，或填写此模型的独立密钥。");
        if (input.isDefault && !input.enabled) throw invalid("默认模型必须启用。");
        const record: ModelRecord = {
            ...input,
            version: (old?.version ?? 0) + 1,
            ...(encryptedKey ? { encryptedKey } : {}),
        };
        const state: ModelState = {
            ...this.state,
            revision: revision + 1,
            items: [
                ...this.state.items
                    .filter((m) => m.id !== input.id)
                    .map((m) => (input.isDefault ? { ...m, isDefault: false } : m)),
                record,
            ],
        };
        await this.repository.save(state, revision, principal, input.id);
        this.state = state;
        return this.list(principal, true);
    }

    /** 验证当前状态。 */
    async test(
        id: string,
        body: unknown,
        principal: VerifiedPrincipal,
    ): Promise<{ ok: boolean; message: string }> {
        this.authorize(principal, true);
        const parsed = z
            .object({ revision: z.number().int().nonnegative() })
            .strict()
            .safeParse(body);
        if (!parsed.success) throw invalid("测试参数无效。");
        if (parsed.data.revision !== this.state.revision) throw modelConflict();
        const record = this.state.items.find((m) => m.id === id);
        if (!record) throw invalid("模型不存在。");
        const releaseProvider = this.providers.acquire(record.provider);
        try {
            if (!this.providers.resolve(record.provider, record.region))
                throw new ServiceError(
                    "MODEL_PROVIDER_UNAVAILABLE",
                    "模型供应商或地域未安装。",
                    409,
                );
            return await this.probeRecord(record, principal);
        } finally {
            releaseProvider();
        }
    }

    /** 在供应商租约内完成探测并结算用量。 */
    private async probeRecord(record: ModelRecord, principal: VerifiedPrincipal) {
        const { id } = record;
        if (
            !this.owner &&
            (this.testing.has(id) || Date.now() - (this.testedAt.get(id) ?? 0) < 3000)
        )
            throw new ServiceError("RATE_LIMITED", "请稍后再测试。", 429);
        const release = await this.acquireTest?.(principal);
        // Admission is asynchronous; another administrator may have started this probe meanwhile.
        if (
            !this.owner &&
            (this.testing.has(id) || Date.now() - (this.testedAt.get(id) ?? 0) < 3000)
        ) {
            release?.();
            throw new ServiceError("RATE_LIMITED", "请稍后再测试。", 429);
        }
        this.testing.add(id);
        this.testedAt.set(id, Date.now());
        const usage = this.usageForTest?.(this.describe(record), principal);
        try {
            await this.probe(this.client(record), usage);
            return { ok: true, message: "连接和工具调用测试通过（不执行任何业务工具）。" };
        } catch (error) {
            if (
                error instanceof ServiceError &&
                /^(MODEL_|TOKEN_BUDGET_|SECURITY_)/.test(error.code)
            )
                throw error;
            return {
                ok: false,
                message: "连接或工具调用测试失败，请检查密钥、地域、模型权限及配额。",
            };
        } finally {
            this.testing.delete(id);
            try {
                await usage?.finalize();
            } finally {
                release?.();
            }
        }
    }
}
