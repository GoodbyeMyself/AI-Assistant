/** 运行追踪、归档与审计。 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import {
    protectSensitiveOutput,
    SENSITIVE_POLICY_VERSION,
    type TracePayloadInfo,
    type TraceExportDocument,
} from "@assistant/contracts";

export interface StoredTracePayload extends TracePayloadInfo {
    encrypted?: string;
    policyVersion: string;
}
export interface EncryptedTracePayload extends StoredTracePayload {
    state: "captured";
    keyId: string;
    digest: string;
    bytes: number;
    encrypted: string;
}
export interface TraceKeyring {
    activeKeyId: string;
    keys: Readonly<Record<string, string>>;
}

/** Separate key from model/MCP credentials. Missing key explicitly disables body capture. */
export class TracePayloadCodec {
    private readonly keys = new Map<string, Buffer>();
    readonly activeKeyId: string | null;

    /** 初始化实例依赖与状态。 */
    constructor(configuration?: string | TraceKeyring) {
        const ring =
            typeof configuration === "string"
                ? { activeKeyId: "primary", keys: { primary: configuration } }
                : configuration;
        if (ring) {
            const materials = new Set<string>();
            for (const [id, key] of Object.entries(ring.keys)) {
                if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !/^[a-f0-9]{64}$/i.test(key))
                    throw new Error("Invalid trace keyring configuration.");
                if (materials.has(key.toLowerCase()))
                    throw new Error("Trace key versions must use distinct key material.");
                materials.add(key.toLowerCase());
                this.keys.set(id, Buffer.from(key, "hex"));
            }
            if (this.keys.size === 0 || this.keys.size > 16 || !this.keys.has(ring.activeKeyId))
                throw new Error("Invalid active trace key.");
        }
        this.activeKeyId = ring?.activeKeyId ?? null;
    }

    /** 已加载的 trace 密钥版本 id 列表（轮换与引用统计用）。 */
    keyIds(): string[] {
        return [...this.keys.keys()];
    }

    /** Only for a server-generated, already protected export document. Never accepts client payloads. */
    sealDocument(value: TraceExportDocument, binding: string): EncryptedTracePayload {
        const serialized = JSON.stringify(value);
        if (Buffer.byteLength(serialized) > 16 * 1024 * 1024)
            throw new Error("Archive size limit exceeded.");
        return this.encrypt(serialized, binding, "archive-v1");
    }

    /** 脱敏后加密快照；无密钥、阻断或超限时返回对应 state。 */
    capture(value: unknown, binding: string, maxBytes = 65_536): StoredTracePayload {
        const policyVersion = SENSITIVE_POLICY_VERSION;
        if (!this.activeKeyId) return { state: "disabled", policyVersion };
        let serialized: string;
        try {
            const candidate = JSON.stringify(protectSensitiveOutput(value));
            if (typeof candidate !== "string") return { state: "blocked", policyVersion };
            serialized = candidate;
        } catch {
            return { state: "blocked", policyVersion };
        }
        const bytes = Buffer.byteLength(serialized);
        // No prefix snapshots: a truncated secret could evade recognition or mislead the reader.
        if (bytes > maxBytes) return { state: "oversized", bytes, policyVersion };
        return this.encrypt(serialized, binding, policyVersion);
    }

    /** 加密当前状态。 */
    private encrypt(
        serialized: string,
        binding: string,
        policyVersion: string,
    ): EncryptedTracePayload {
        if (!this.activeKeyId) throw new Error("Trace encryption is disabled.");
        const key = this.keys.get(this.activeKeyId);
        if (!key) throw new Error("Trace key unavailable.");
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", key, iv);
        cipher.setAAD(Buffer.from(binding));
        const encrypted = Buffer.concat([cipher.update(serialized, "utf8"), cipher.final()]);
        return {
            state: "captured",
            bytes: Buffer.byteLength(serialized),
            keyId: this.activeKeyId,
            policyVersion,
            digest: createHash("sha256").update(serialized).digest("hex"),
            encrypted: Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64"),
        };
    }

    /** 解码当前状态。 */
    decode(value: StoredTracePayload, binding: string): unknown {
        const key = value.keyId ? this.keys.get(value.keyId) : undefined;
        if (!key || !value.encrypted || value.state !== "captured")
            throw new Error("Trace content is unavailable.");
        const bytes = Buffer.from(value.encrypted, "base64");
        const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
        decipher.setAuthTag(bytes.subarray(12, 28));
        decipher.setAAD(Buffer.from(binding));
        return JSON.parse(
            Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8"),
        ) as unknown;
    }
    reencrypt(value: EncryptedTracePayload, binding: string): EncryptedTracePayload;
    reencrypt(value: StoredTracePayload, binding: string): StoredTracePayload;

    /** 校验 digest 后用当前 active 密钥重加密已捕获载荷。 */
    reencrypt(value: StoredTracePayload, binding: string): StoredTracePayload {
        if (value.state !== "captured") return value;
        const decoded = this.decode(value, binding);
        const serialized = JSON.stringify(decoded);
        if (
            Buffer.byteLength(serialized) > 16 * 1024 * 1024 ||
            createHash("sha256").update(serialized).digest("hex") !== value.digest
        )
            throw new Error("Trace content integrity verification failed.");
        return this.encrypt(serialized, binding, value.policyVersion);
    }
}

/** 对外 API 只暴露载荷元数据，不含密文。 */
export function payloadInfo(payload: StoredTracePayload): TracePayloadInfo {
    return {
        state: payload.state,
        ...(payload.bytes === undefined ? {} : { bytes: payload.bytes }),
        ...(payload.digest === undefined ? {} : { digest: payload.digest }),
        ...(payload.expiredAt === undefined ? {} : { expiredAt: payload.expiredAt }),
        ...(payload.keyId === undefined ? {} : { keyId: payload.keyId }),
    };
}
