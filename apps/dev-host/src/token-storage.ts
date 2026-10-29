type TokenStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function tokenStorageKey(backend: string): string {
  return `assistant:dev-host:token:${encodeURIComponent(backend)}`;
}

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

export function saveToken(storage: TokenStorage, key: string, token: string): void {
  storage.setItem(key, token);
}

export function removeToken(storage: TokenStorage, key: string): void {
  storage.removeItem(key);
}
