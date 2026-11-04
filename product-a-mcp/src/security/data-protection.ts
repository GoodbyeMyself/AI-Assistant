/** data-protection 模块；所属目录：product-a-mcp/src/security。 */

import { createHash } from "node:crypto";
import type { ProtectionAuditEvent } from "../audit/protection-audit.js";

const SECRET_FIELD =
    /^(?:password|passwd|pwd|secret|clientsecret|apikey|authorization|accesstoken|refreshtoken|idtoken|token|credential|credentials|privatekey|connectionstring)$/i;
const SECRET_VALUE =
    /(?:-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+/=-]{12,}|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|\bsk-[A-Za-z0-9_-]{16,}|\b(?:password|passwd|api[_-]?key|client[_-]?secret|access[_-]?token)["']?\s*[:=]\s*["']?[^\s,;]{4,}|\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@)/i;
const PHONE = /(?<!\d)(?:\+?86[- ]?)?(1[3-9]\d{9})(?!\d)/g;
const EMAIL = /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const ID_NUMBER =
    /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g;
const ID_FIELD =
    /^(?:idcard|idnumber|identitynumber|identitycard|identityno|nationalid|citizenid|身份证|身份证号|身份证号码|证件号|证件号码)$/i;
const PHONE_FIELD = /^(?:phone|phonenumber|mobile|mobilenumber|telephone|tel|手机号|电话)$/i;
const EMAIL_FIELD = /^(?:email|emailaddress|mail|邮箱|电子邮箱)$/i;

/** Published inside outputSchema so rules and algorithm changes require explicit approval. */
export const DATA_PROTECTION_POLICY = Object.freeze({
    version: "product-a-sensitive-v2",
    secretField: SECRET_FIELD.toString(),
    secretValue: SECRET_VALUE.toString(),
    phone: PHONE.toString(),
    email: EMAIL.toString(),
    identity: ID_NUMBER.toString(),
    identityField: ID_FIELD.toString(),
    numericPhoneField: PHONE_FIELD.toString(),
    emailField: EMAIL_FIELD.toString(),
    actions:
        "remove-secret-and-identity;mask-phone-first3-last4;mask-email-first1-domain;block-numeric-phone;configured-path-mask-or-remove;v2",
});
export const DATA_PROTECTION_DIGEST = createHash("sha256")
    .update(JSON.stringify(DATA_PROTECTION_POLICY), "utf8")
    .digest("hex");

export type FieldProtectionRule = { readonly path: string; readonly action: "remove" | "mask" };

/** Rule declarations are bound to this Tool's output Schema, never to model input. */
export function validateProtectionRules(
    schema: unknown,
    rules: readonly FieldProtectionRule[],
): void {
    const seen = new Set<string>();
    for (const rule of rules) {
        if (seen.has(rule.path)) throw new Error("Duplicate protection path.");
        seen.add(rule.path);
        let node: unknown = schema;
        const segments = rule.path.split(".");
        for (let index = 0; index < segments.length; index++) {
            if (!node || typeof node !== "object" || Array.isArray(node))
                throw new Error("Invalid protection path.");
            const current = node as Record<string, unknown>;
            const part = segments[index]!;
            if (current["type"] === "array" && part === "*") {
                if (index === segments.length - 1)
                    throw new Error("Array elements cannot be removed or masked directly.");
                node = current["items"];
            } else if (current["type"] === "object" && part !== "*") {
                const properties = current["properties"];
                if (
                    !properties ||
                    typeof properties !== "object" ||
                    Array.isArray(properties) ||
                    !Object.hasOwn(properties, part)
                )
                    throw new Error("Protection path is not declared by output Schema.");
                if (
                    index === segments.length - 1 &&
                    rule.action === "remove" &&
                    Array.isArray(current["required"]) &&
                    current["required"].includes(part)
                )
                    throw new Error("Required output fields cannot be removed.");
                node = (properties as Record<string, unknown>)[part];
            } else throw new Error("Invalid protection path.");
        }
        if (
            rule.action === "mask" &&
            (!node ||
                typeof node !== "object" ||
                (node as Record<string, unknown>)["type"] !== "string")
        )
            throw new Error("Mask requires a string field.");
    }
}

/** 提供防护摘要。 */
export function protectionDigest(rules: readonly FieldProtectionRule[]): string {
    return createHash("sha256")
        .update(JSON.stringify({ base: DATA_PROTECTION_DIGEST, rules }), "utf8")
        .digest("hex");
}

/** Audit contains only a fixed event, tool name, policy digest, status and aggregate counts. */
export function protectConfiguredResult(
    value: unknown,
    rules: readonly FieldProtectionRule[],
    tool: string,
    audit?: (event: ProtectionAuditEvent) => void,
): unknown {
    const policySnapshot = {
        version: DATA_PROTECTION_POLICY.version,
        rules: [
            ...rules.map((rule) => ({
                target: rule.path,
                action: rule.action === "mask" ? "遮盖" : "移除",
                description: rule.action === "mask" ? "字段值替换为 ***" : "从响应中移除此字段",
            })),
            {
                target: "通用：敏感字段",
                action: "移除",
                description: `按字段名称匹配并移除。匹配规则：${DATA_PROTECTION_POLICY.secretField}；${DATA_PROTECTION_POLICY.identityField}`,
            },
            {
                target: "通用：敏感文本",
                action: "替换",
                description: `匹配后替换为 [敏感内容已移除]。匹配规则：${DATA_PROTECTION_POLICY.secretValue}`,
            },
            {
                target: "通用：手机号",
                action: "遮盖",
                description: `保留前三位和后四位，中间替换为 ****。匹配规则：${DATA_PROTECTION_POLICY.phone}`,
            },
            {
                target: "通用：邮箱",
                action: "遮盖",
                description: `保留首字符及域名，中间替换为 ***。匹配规则：${DATA_PROTECTION_POLICY.email}`,
            },
            {
                target: "通用：证件号",
                action: "移除或替换",
                description: `独立字段值移除，文本内替换为 [证件号已移除]。匹配规则：${DATA_PROTECTION_POLICY.identity}`,
            },
            {
                target: "通用：异常敏感格式",
                action: "阻止",
                description:
                    "无法安全处理的数字手机号、不安全整数、无法识别格式的非空电话/邮箱字段、超出结构大小或深度限制时，拒绝返回结果。",
            },
        ],
    };
    let removed = 0;
    let masked = 0;
    let result: unknown;
    try {
        const copy = structuredClone(value);
        for (const rule of rules) {
            const parts = rule.path.split(".");

            /** 应用当前状态。 */
            const apply = (current: unknown, index: number): void => {
                if (current === null || typeof current !== "object") return;
                const part = parts[index]!;
                if (part === "*") {
                    if (Array.isArray(current))
                        for (const child of current) apply(child, index + 1);
                    return;
                }
                if (Array.isArray(current) || !Object.hasOwn(current, part)) return;
                const object = current as Record<string, unknown>;
                if (index < parts.length - 1) {
                    apply(object[part], index + 1);
                    return;
                }
                if (rule.action === "remove") {
                    delete object[part];
                    removed++;
                } else {
                    if (typeof object[part] !== "string")
                        throw new Error("Protected field must be a string.");
                    object[part] = "***";
                    masked++;
                }
            };
            apply(copy, 0);
        }
        result = protectProductAResult(copy);
    } catch {
        const event: ProtectionAuditEvent = {
            event: "data_protection",
            tool,
            policyDigest: protectionDigest(rules),
            status: "blocked",
            removed,
            masked,
            policySnapshot,
        };
        console.error(JSON.stringify({ ...event, policySnapshot: undefined }));
        audit?.(event);
        throw new Error("Data protection failed.");
    }
    const event: ProtectionAuditEvent = {
        event: "data_protection",
        tool,
        policyDigest: protectionDigest(rules),
        status: "processed",
        removed,
        masked,
        policySnapshot,
    };
    console.error(JSON.stringify({ ...event, policySnapshot: undefined }));
    audit?.(event);
    return result;
}

/** Runs after original business authorization and field projection, before any MCP result or receipt. */
export function protectProductAResult(value: unknown): unknown {
    let count = 0;

    /** 遍历当前状态。 */
    const visit = (item: unknown, depth: number): unknown => {
        if (++count > 50000 || depth > 32)
            throw new Error("Protected result exceeds structural limits.");
        if (typeof item === "string") {
            if (SECRET_VALUE.test(item)) return "[敏感内容已移除]";
            return item
                .replace(ID_NUMBER, "[证件号已移除]")
                .replace(
                    PHONE,
                    (_match, phone: string) => `${phone.slice(0, 3)}****${phone.slice(-4)}`,
                )
                .replace(
                    EMAIL,
                    (email) => `${email.slice(0, 1)}***${email.slice(email.lastIndexOf("@"))}`,
                );
        }
        if (typeof item === "number") {
            if (
                (Number.isInteger(item) && !Number.isSafeInteger(item)) ||
                /^1[3-9]\d{9}$/.test(String(item))
            )
                throw new Error("Numeric protected identifiers cannot be safely masked.");
            return item;
        }
        if (item === null || typeof item === "boolean") return item;
        if (Array.isArray(item)) return item.map((child) => visit(child, depth + 1));
        if (typeof item !== "object") throw new Error("Unsupported protected result value.");
        const result: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(item)) {
            const field = key.replace(/[-_\s]/g, "");
            if (SECRET_FIELD.test(field) || ID_FIELD.test(field)) continue;
            if (
                (PHONE_FIELD.test(field) || EMAIL_FIELD.test(field)) &&
                typeof child === "string" &&
                child !== "" &&
                !/[*＊•]{2,}/.test(child) &&
                !EMAIL.test(child) &&
                !PHONE.test(child)
            ) {
                EMAIL.lastIndex = 0;
                PHONE.lastIndex = 0;
                throw new Error("Unrecognized protected field format.");
            }
            EMAIL.lastIndex = 0;
            PHONE.lastIndex = 0;
            if (
                typeof child === "number" &&
                PHONE_FIELD.test(field) &&
                /^1[3-9]\d{9}$/.test(String(child))
            )
                throw new Error(
                    "Numeric phone fields cannot be safely masked without changing type.",
                );
            if (
                typeof child === "string" &&
                /^\s*[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\s*$/.test(
                    child,
                )
            )
                continue;
            Object.defineProperty(result, key, {
                value: visit(child, depth + 1),
                enumerable: true,
                writable: true,
                configurable: true,
            });
        }
        return result;
    };
    return visit(value, 0);
}
