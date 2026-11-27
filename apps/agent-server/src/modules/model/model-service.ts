/** 平台与个人模型的配置持久化、密钥加解密及连接探测。 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { UsageCollector } from "../usage/usage-collector.js";
import { ChatOpenAI } from "@langchain/openai";
import type { VerifiedPrincipal } from "@assistant/context";
import type { ModelConfigurationDto, ModelDto } from "@assistant/contracts";
import { z } from "zod";
import { ServiceError } from "../../shared/errors.js";
import {
    modelConflict,
    type ModelRecord,
    type ModelRepository,
    type ModelState,
} from "./model-repository.js";

const schema = z
    .object({
        revision: z.number().int().nonnegative(),
        id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
        name: z.string().trim().min(1).max(80),
        provider: z.enum(["deepseek", "qwen"]),
        model: z
            .string()
            .trim()
            .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/),
        region: z.enum(["cn", "intl", "us"]),
        apiKey: z
            .string()
            .trim()
            .min(1)
            .max(1024)
            .regex(/^[\x21-\x7e]+$/)
            .optional(),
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

/** 对外 DTO：永不返回明文密钥，仅暴露 keyConfigured。 */
const safe = ({ encryptedKey, ...record }: ModelRecord): ModelDto => ({
    ...record,
    keyConfigured: encryptedKey.length > 0,
});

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
        private readonly environment: NodeJS.ProcessEnv,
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
    private decrypt(record: ModelRecord): string {
        try {
            const [iv, tag, data] = record.encryptedKey
                .split(".")
                .map((v) => Buffer.from(v, "base64"));
            if (!iv || !tag || !data) throw new Error("Invalid encrypted key");
            const decipher = createDecipheriv("aes-256-gcm", this.key, iv);
            decipher.setAAD(Buffer.from(this.credentialScope(record.id)));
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
        this.state = await this.repository.initialize(() => {
            const apiKey = this.owner ? undefined : this.environment["DEEPSEEK_API_KEY"]?.trim();
            if (!apiKey) return { revision: 0, items: [] };
            const base = this.environment["DEEPSEEK_BASE_URL"]?.replace(/\/$/, "");
            if (base && !["https://api.deepseek.com", "https://api.deepseek.com/v1"].includes(base))
                throw invalid("旧 DeepSeek 地址不是官方地址，请通过模型管理重新配置。");
            return {
                revision: 0,
                items: [
                    {
                        id: "default",
                        name: "DeepSeek",
                        provider: "deepseek",
                        model: this.environment["MODEL_NAME"]?.trim() || "deepseek-chat",
                        region: "cn",
                        enabled: true,
                        isDefault: true,
                        version: 1,
                        maxTokens: 2048,
                        temperature: 0,
                        encryptedKey: this.encrypt("default", apiKey),
                    },
                ],
            };
        });
        // Fail closed at boot for an incorrect master key, without contacting any model service.
        for (const item of this.state.items) this.decrypt(item);
    }

    /** 列出当前状态。 */
    list(principal: VerifiedPrincipal, management = false): ModelConfigurationDto {
        this.authorize(principal, management);
        return {
            revision: this.state.revision,
            items: this.state.items.filter((m) => management || m.enabled).map(safe),
        };
    }

    /** 选择当前状态。 */
    select(id?: string, principal?: VerifiedPrincipal): ModelRecord {
        this.authorize(principal);
        const record = id
            ? this.state.items.find((m) => m.id === id)
            : this.state.items.find((m) => m.isDefault && m.enabled);
        if (!record?.enabled)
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
        return `${m.id}@${m.version}`;
    }

    /** 按 Run 记录的 version 字符串解析模型 DTO（不含密钥）。 */
    describeVersion(version: string, principal?: VerifiedPrincipal): ModelDto {
        this.authorize(principal);
        const record = this.state.items.find((m) => m.id + "@" + m.version === version);
        if (!record)
            throw new ServiceError("MODEL_CONFIGURATION_CHANGED", "模型配置版本已变化。", 409);
        return safe(record);
    }

    /** 按 version 字符串实例化 ChatOpenAI；配置变化或未启用时拒绝服务 Run。 */
    modelForVersion(
        version: string,
        principal?: VerifiedPrincipal,
        beforeRequest?: () => Promise<void>,
    ): ChatOpenAI {
        this.authorize(principal);
        const record = this.state.items.find((m) => `${m.id}@${m.version}` === version);
        if (!record?.enabled)
            throw new ServiceError(
                "MODEL_CONFIGURATION_CHANGED",
                "模型配置已变化或停用，请重新发起请求；待确认操作不能使用新配置恢复。",
                409,
            );
        return this.client(record, beforeRequest);
    }

    /** 按 provider/region 选择官方兼容 baseURL，并应用输出 Token 上限与 thinking 关闭策略。 */
    private client(record: ModelRecord, beforeRequest?: () => Promise<void>): ChatOpenAI {
        const baseURL =
            record.provider === "deepseek"
                ? "https://api.deepseek.com"
                : record.region === "intl"
                  ? "https://dashscope-intl.aliyuncs.com/compatible-mode/v1"
                  : record.region === "us"
                    ? "https://dashscope-us.aliyuncs.com/compatible-mode/v1"
                    : "https://dashscope.aliyuncs.com/compatible-mode/v1";
        return new ChatOpenAI({
            apiKey: this.decrypt(record),
            model: record.model,
            temperature: record.temperature,
            maxTokens: Math.min(record.maxTokens, this.outputTokenLimit?.() ?? record.maxTokens),
            maxRetries: 0,
            timeout: 30000,
            streamUsage: true,
            configuration: {
                baseURL,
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
            modelKwargs:
                record.provider === "deepseek"
                    ? { thinking: { type: "disabled" } }
                    : { enable_thinking: false },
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
        if (!apiKey && (!old || old.provider !== input.provider || old.region !== input.region))
            throw invalid("新增模型或更换供应商、地域时必须填写 API Key。");
        if (input.isDefault && !input.enabled) throw invalid("默认模型必须启用。");
        const record: ModelRecord = {
            ...input,
            version: (old?.version ?? 0) + 1,
            encryptedKey: apiKey ? this.encrypt(input.id, apiKey) : old!.encryptedKey,
        };
        const state: ModelState = {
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
        const usage = this.usageForTest?.(safe(record), principal);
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
