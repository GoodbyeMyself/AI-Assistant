/** Pure, bounded safeguards. Business-specific classification belongs to the MCP. */
export const SENSITIVE_POLICY_VERSION = "sensitive-v1";

export class SensitiveDataError extends Error {
    /** 初始化实例依赖与状态。 */
    constructor() {
        super("Sensitive data was blocked by the platform policy.");
        this.name = "SensitiveDataError";
    }
}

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

/** 提供安全Placeholder。 */
const safePlaceholder = (value: unknown): boolean =>
    value === null || value === "" || value === "[REDACTED]" || value === "***";

/** 提供normalized键。 */
const normalizedKey = (key: string): string => key.replace(/[-_\s]/g, "");

/** 保护文本。 */
function protectText(value: string): string {
    if (SECRET_VALUE.test(value)) throw new SensitiveDataError();
    return value
        .replace(ID_NUMBER, "[证件号已移除]")
        .replace(PHONE, (_match, phone: string) => `${phone.slice(0, 3)}****${phone.slice(-4)}`)
        .replace(EMAIL, (email) => {
            const at = email.lastIndexOf("@");
            const local = email.slice(0, at);
            return `${local.slice(0, 1)}***${email.slice(at)}`;
        });
}

/** Returns a new JSON value. An exact identity-number object field is omitted. */
export function protectSensitiveOutput(value: unknown): unknown {
    let nodes = 0;

    /** 遍历当前状态。 */
    const visit = (item: unknown, depth: number): unknown => {
        if (++nodes > 50000 || depth > 32) throw new SensitiveDataError();
        if (typeof item === "string") return protectText(item);
        if (typeof item === "number") {
            if (
                (Number.isInteger(item) && !Number.isSafeInteger(item)) ||
                /^1[3-9]\d{9}$/.test(String(item))
            )
                throw new SensitiveDataError();
            return item;
        }
        if (item === null || item === undefined || typeof item === "boolean") return item;
        if (Array.isArray(item)) return item.map((child) => visit(child, depth + 1));
        if (typeof item !== "object") throw new SensitiveDataError();
        const result: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(item)) {
            const field = normalizedKey(key);
            if (SECRET_FIELD.test(field) && !safePlaceholder(child)) throw new SensitiveDataError();
            if (ID_FIELD.test(field) && !safePlaceholder(child)) continue;
            if (
                (PHONE_FIELD.test(field) || EMAIL_FIELD.test(field)) &&
                typeof child === "string" &&
                !safePlaceholder(child) &&
                protectText(child) === child &&
                !/[*＊•]{2,}/.test(child)
            )
                throw new SensitiveDataError();
            if (
                typeof child === "number" &&
                PHONE_FIELD.test(field) &&
                /^1[3-9]\d{9}$/.test(String(child))
            )
                throw new SensitiveDataError();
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

/** Reject input instead of silently changing a business write or exact-match query. */
export function assertSensitiveInputSafe(value: unknown): void {
    const protectedValue = protectSensitiveOutput(value);
    if (JSON.stringify(protectedValue) !== JSON.stringify(value)) throw new SensitiveDataError();
}
