/** 宿主一次性交接码：从 URL hash 兑换平台会话，并处理与已登录平台账号的冲突。 */

import type { PlatformUser } from "./api.js";

/**
 * 读取 hash 中的交接码后立即清掉 hash，
 * 避免刷新或分享链接时重复提交一次性 ticket。
 */
function captureHandoff(): string | undefined {
    const match = window.location.hash.match(/^#assistant-handoff=([a-f0-9]{64})$/);

    if (!window.location.hash.startsWith("#assistant-handoff=")) return undefined;

    window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + window.location.search,
    );

    return match?.[1];
}

export const initialHostHandoff = captureHandoff();

export interface HostHandoffInfo {
    sourceName: string;
    displayName: string;
    linked: boolean;
    conflict: boolean;
    canLink: boolean;
    currentDisplayName?: string;
}

type HostRequest = <T>(path: string, init?: RequestInit) => Promise<T>;

export type HostLoginResult =
    | { kind: "ready"; user: PlatformUser }
    | { kind: "choice"; info: HostHandoffInfo };

let pendingHostLogin: { ticket: string; promise: Promise<HostLoginResult> } | undefined;

const credentialLogins = new WeakMap<
    () => string,
    Promise<{ ticket: string; result: HostLoginResult }>
>();

/**
 * 开发/嵌入场景用 Bearer 换 web-ticket，再走与业务宿主相同的 inspect/exchange 流程。
 * 同一 getCredential 引用只发起一次请求，避免重复换票。
 */
export function beginCredentialHostLogin(
    getCredential: () => string,
    request: HostRequest,
    fetchImpl: typeof fetch = fetch,
    origin = window.location.origin,
): Promise<{ ticket: string; result: HostLoginResult }> {
    const existing = credentialLogins.get(getCredential);

    if (existing) return existing;

    const promise = (async () => {
        const response = await fetchImpl("/api/v1/embed/web-tickets", {
            method: "POST",
            credentials: "omit",
            redirect: "error",
            cache: "no-store",
            headers: {
                authorization: `Bearer ${getCredential()}`,
                "content-type": "application/json",
            },
            body: JSON.stringify({ targetOrigin: origin }),
        });

        if (!response.ok)
            throw new Error(
                "Token 登录交接失败，请检查真实 Token、后端账号模式及开发页面 Origin 配置。",
            );

        const value = (await response.json()) as { ticket?: unknown };

        if (typeof value.ticket !== "string" || !/^[a-f0-9]{64}$/.test(value.ticket))
            throw new Error("后端返回的登录交接码无效。");

        return { ticket: value.ticket, result: await beginHostLogin(value.ticket, request) };
    })();

    credentialLogins.set(getCredential, promise);

    return promise;
}

/** 用户确认 switch/link 或自动 exchange 后，拉取最新 session 作为平台用户。 */
export async function completeHostLogin(
    ticket: string,
    action: "exchange" | "switch" | "link",
    request: HostRequest,
): Promise<PlatformUser> {
    await request("host-handoff", { method: "POST", body: JSON.stringify({ ticket, action }) });

    return request<PlatformUser>("session");
}

/**
 * inspect 交接信息；无冲突则直接 exchange。
 * 同一 ticket 在 React StrictMode 重挂载间共享 promise，防止一次性码提交两次。
 */
export function beginHostLogin(ticket: string, request: HostRequest): Promise<HostLoginResult> {
    if (pendingHostLogin?.ticket === ticket) return pendingHostLogin.promise;

    const promise = (async (): Promise<HostLoginResult> => {
        const info = await request<HostHandoffInfo>("host-handoff", {
            method: "POST",
            body: JSON.stringify({ ticket, action: "inspect" }),
        });

        if (info.conflict) return { kind: "choice", info };

        return { kind: "ready", user: await completeHostLogin(ticket, "exchange", request) };
    })();

    pendingHostLogin = { ticket, promise };

    return promise;
}
