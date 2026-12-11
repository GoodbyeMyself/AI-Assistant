/** 平台账号 REST 客户端类型与 /api/v1/auth 请求封装。 */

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

/** 携带平台 Cookie 与 JSON 头；非登录类接口 401 时广播会话过期供壳层跳转。 */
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
