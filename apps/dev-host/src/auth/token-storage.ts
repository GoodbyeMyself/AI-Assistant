/**
 * 按后端地址隔离的 localStorage Token 读写；校验失败时清除脏数据，避免反复连接报错。
 */

type TokenStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** 存储键包含 encode 后的后端 URL，切换 ASSISTANT_API_TARGET 时不会串用旧 Token。 */
export function tokenStorageKey(backend: string): string {
    return `assistant:dev-host:token:${encodeURIComponent(backend)}`;
}

/** 读取并校验本地 Token；格式非法则删除条目并返回 undefined。 */
export function loadToken(
    storage: TokenStorage,
    key: string,
    validate: (value: string) => string,
): string | undefined {
    const stored = storage.getItem(key);
    if (stored === null) return;

    try {
        return validate(stored);
    } catch {
        storage.removeItem(key);
        return;
    }
}

/** 持久化已通过校验的 Token。 */
export function saveToken(storage: TokenStorage, key: string, token: string): void {
    storage.setItem(key, token);
}

/** 断开连接或登出时移除本地 Token。 */
export function removeToken(storage: TokenStorage, key: string): void {
    storage.removeItem(key);
}
