/** API模块，负责 pages/accounts 下的实现。 */

export interface PlatformUser {
    id: string;
    displayName: string;
    isAdmin: boolean;
    accountType: "local" | "host";
}
export interface AccountRow {
    id: string;
    username: string;
    displayName: string;
    role: "user" | "admin";
    disabled: boolean;
    createdAt: string;
    accountType: "local" | "host";
}

/** 提供账号请求。 */
export async function accountRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`/api/v1/auth/${path}`, {
        ...init,
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: { "content-type": "application/json", "x-platform-request": "1", ...init.headers },
    });
    if (response.status === 401 && !["login", "config", "password", "host-handoff"].includes(path))
        window.dispatchEvent(new Event(sessionExpiredEvent));
    const data = (await response.json()) as { message?: unknown };
    if (!response.ok)
        throw new Error(typeof data.message === "string" ? data.message : "请求失败，请稍后重试。");
    return data as T;
}
export const sessionExpiredEvent = "assistant-platform-session-expired";
