/** 令牌存储模块，负责 src/auth 下的实现。 */

type TokenStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** 提供令牌存储键。 */
export function tokenStorageKey(backend: string): string {
    return `assistant:dev-host:token:${encodeURIComponent(backend)}`;
}

/** 加载令牌。 */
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

/** 保存令牌。 */
export function saveToken(storage: TokenStorage, key: string, token: string): void {
    storage.setItem(key, token);
}

/** 移除令牌。 */
export function removeToken(storage: TokenStorage, key: string): void {
    storage.removeItem(key);
}
