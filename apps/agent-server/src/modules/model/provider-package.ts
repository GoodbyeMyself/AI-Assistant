/** 验证本地声明式供应商制品的签名、协议和网络目标。 */
import { createHash, createPublicKey, verify } from "node:crypto";
import { open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

export const providerIdSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);
export const providerModelIdSchema = z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/);
const versionSchema = z.string().regex(/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/);
const maxBytes = 256 * 1024;
const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");

/** 接受体积及尺寸受限的 PNG，供浏览器以固定 MIME 的图片方式渲染。 */
function isPngIcon(value: string) {
    const bytes = Buffer.from(value, "base64");
    return (
        bytes.length >= 33 &&
        bytes.length <= 16 * 1024 &&
        bytes.subarray(0, 8).equals(pngSignature) &&
        bytes.readUInt32BE(8) === 13 &&
        bytes.toString("ascii", 12, 16) === "IHDR" &&
        [bytes.readUInt32BE(16), bytes.readUInt32BE(20)].every((size) => size > 0 && size <= 256)
    );
}
const manifestSchema = z.strictObject({
    protocolVersion: z.literal(1),
    id: providerIdSchema,
    version: versionSchema,
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(240).optional(),
    iconPng: z.base64().max(21848).refine(isPngIcon, "模型包图标须为受限的 PNG。").optional(),
    regions: z
        .array(
            z.strictObject({
                id: providerIdSchema,
                label: z.string().trim().min(1).max(80),
                baseURL: z.url().max(300),
            }),
        )
        .min(1)
        .max(20),
    models: z
        .array(
            z.strictObject({
                id: providerModelIdSchema,
                label: z.string().trim().min(1).max(80),
                regionIds: z.array(providerIdSchema).min(1).max(20),
                capabilities: z
                    .array(z.enum(["chat", "tool-calling"]))
                    .min(1)
                    .max(2),
            }),
        )
        .max(100)
        .optional(),
    // 协议 1 只允许兼容调用器明确支持的扩展参数，避免覆盖认证、工具或运行上限。
    parameters: z.strictObject({
        thinking: z.strictObject({ type: z.literal("disabled") }).optional(),
        enable_thinking: z.literal(false).optional(),
    }),
});
const envelopeSchema = z.strictObject({
    keyId: providerIdSchema,
    manifest: z.base64(),
    signature: z.base64(),
});
const trustSchema = z.strictObject({
    keys: z.record(providerIdSchema, z.string()),
    endpoints: z.record(providerIdSchema, z.array(z.url())),
});

export type ProviderManifest = z.infer<typeof manifestSchema>;
export type ProviderTrust = z.infer<typeof trustSchema>;

/** 读取部署信任配置，目录无制品时仍可启动。 */
export function readProviderTrust(value?: string): ProviderTrust {
    return value ? trustSchema.parse(JSON.parse(value)) : { keys: {}, endpoints: {} };
}

/** 同时验证完整包摘要、原始清单签名和部署级端点授权。 */
export function verifyProviderPackage(bytes: Buffer, trust: ProviderTrust) {
    if (bytes.length > maxBytes) throw new Error("模型包超出大小限制。");
    const envelope = envelopeSchema.parse(JSON.parse(bytes.toString("utf8")));
    const key = Object.hasOwn(trust.keys, envelope.keyId) && trust.keys[envelope.keyId];
    if (!key) throw new Error("未知模型包发布者。");
    const publicKey = createPublicKey(key);
    const payload = Buffer.from(envelope.manifest, "base64");
    if (
        publicKey.asymmetricKeyType !== "ed25519" ||
        !verify(null, payload, publicKey, Buffer.from(envelope.signature, "base64"))
    ) {
        throw new Error("模型包签名无效。");
    }
    const manifest = manifestSchema.parse(JSON.parse(payload.toString("utf8")));
    const allowed = Object.hasOwn(trust.endpoints, manifest.id) ? trust.endpoints[manifest.id] : [];
    for (const { baseURL } of manifest.regions) {
        const url = new URL(baseURL);
        if (
            url.protocol !== "https:" ||
            url.username ||
            url.password ||
            url.search ||
            url.hash ||
            !allowed?.includes(baseURL)
        )
            throw new Error("模型包包含未经批准的端点。");
    }
    const regionIds = new Set(manifest.regions.map(({ id }) => id));
    if (regionIds.size !== manifest.regions.length) throw new Error("模型包存在重复地域。");
    const modelIds = new Set<string>();
    for (const model of manifest.models ?? []) {
        // 推荐条目必须引用同一个签名包声明的地域，且在目录里唯一。
        if (
            modelIds.has(model.id) ||
            new Set(model.regionIds).size !== model.regionIds.length ||
            new Set(model.capabilities).size !== model.capabilities.length ||
            !model.regionIds.every((id) => regionIds.has(id))
        )
            throw new Error("模型包推荐目录包含重复模型、重复标签或无效地域。");
        modelIds.add(model.id);
    }
    return {
        manifest,
        digest: createHash("sha256").update(bytes).digest("hex"),
        encoded: bytes.toString("base64"),
    };
}

/** 每次读取都从文件重新验证；坏制品不会进入可安装列表。 */
export async function scanProviderPackages(directory: string | undefined, trust: ProviderTrust) {
    if (!directory) return [];
    const entries = await readdir(directory, { withFileTypes: true });
    const packages = new Map<string, ReturnType<typeof verifyProviderPackage>>();
    for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".modelpkg.json")) continue;
        try {
            const file = await open(join(directory, entry.name), "r");
            try {
                const buffer = Buffer.alloc(maxBytes + 1);
                let size = 0;
                while (size < buffer.length) {
                    const { bytesRead } = await file.read(buffer, size, buffer.length - size);
                    if (!bytesRead) break;
                    size += bytesRead;
                }
                const pkg = verifyProviderPackage(buffer.subarray(0, size), trust);
                packages.set(pkg.digest, pkg);
            } finally {
                await file.close();
            }
        } catch {
            // 可安装目录仅发布可信制品。安装时按摘要查找，缺失时明确拒绝变更。
        }
    }
    return [...packages.values()];
}
