/** sanitizediagnostic模块，负责 src/diagnostics 下的实现。 */

const SENSITIVE_KEY = /(api[-_]?key|authorization|credential|password|secret|token)/i;

/** 清理Diagnostic。 */
export function sanitizeDiagnostic(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map((item) => sanitizeDiagnostic(item));
    }

    if (value !== null && typeof value === "object") {
        return Object.fromEntries(
            Object.entries(value).map(([key, entryValue]) => [
                key,
                SENSITIVE_KEY.test(key) ? "[REDACTED]" : sanitizeDiagnostic(entryValue),
            ]),
        );
    }

    return value;
}
