/** 递归脱敏诊断结构中的敏感键，供对外日志与调试输出使用。 */

const SENSITIVE_KEY = /(api[-_]?key|authorization|credential|password|secret|token)/i;

/**
 * 深拷贝式清理未知诊断值：数组与对象递归处理，键名匹配敏感模式则替换为占位符。
 */
export function sanitizeDiagnostic(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map((item) => sanitizeDiagnostic(item));
    }

    if (value !== null && typeof value === "object") {
        // 按键遍历；键名本身命中敏感规则时不继续展开该字段值。
        return Object.fromEntries(
            Object.entries(value).map(([key, entryValue]) => [
                key,
                SENSITIVE_KEY.test(key) ? "[REDACTED]" : sanitizeDiagnostic(entryValue),
            ]),
        );
    }

    return value;
}
