/**
 * 平台侧通用脱敏：遍历 JSON 输出掩码/剔除 PII，输入侧则要求与脱敏后完全一致否则拒绝。
 *
 * 业务专属分类仍由 MCP 与原系统负责；此处只做有界、纯函数的安全网。
 */
export const SENSITIVE_POLICY_VERSION = "sensitive-v1";

export class SensitiveDataError extends Error {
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

/** 视为已脱敏占位，允许密钥类字段保留此类值而不抛错。 */
const safePlaceholder = (value: unknown): boolean =>
    value === null || value === "" || value === "[REDACTED]" || value === "***";

/** 字段名规范化：忽略连字符、下划线与空格后再匹配敏感名模式。 */
const normalizedKey = (key: string): string => key.replace(/[-_\s]/g, "");

/** 字符串层：命中密钥模式抛错，否则掩码证件号/手机/邮箱。 */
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

/**
 * 深度拷贝并脱敏 JSON 值；整型非安全整数、裸手机号等直接拒绝。
 *
 * 对象上完整身份证号字段整段省略；其它字段递归处理。
 */
export function protectSensitiveOutput(value: unknown): unknown {
    let nodes = 0;

    const visit = (item: unknown, depth: number): unknown => {
        // 防止恶意或超大结构拖垮遍历。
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

            // 对象字段上的完整证件号直接丢弃该键，不在输出中保留。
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

/** 输入须与 protectSensitiveOutput 结果 JSON 完全一致，否则视为含敏感信息并拒绝。 */
export function assertSensitiveInputSafe(value: unknown): void {
    const protectedValue = protectSensitiveOutput(value);
    if (JSON.stringify(protectedValue) !== JSON.stringify(value)) throw new SensitiveDataError();
}
