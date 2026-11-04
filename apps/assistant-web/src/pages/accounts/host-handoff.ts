/** 宿主交接模块，负责 pages/accounts 下的实现。 */

import type { PlatformUser } from "./api.js";

/** Remove the one-time code before routing, requests or user interaction. No persistent browser storage. */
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

/** Real dev-host credentials use the same trusted handoff as the embedded host. */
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

/** 完成宿主Login。 */
export async function completeHostLogin(
    ticket: string,
    action: "exchange" | "switch" | "link",
    request: HostRequest,
): Promise<PlatformUser> {
    await request("host-handoff", { method: "POST", body: JSON.stringify({ ticket, action }) });
    return request<PlatformUser>("session");
}

/** React StrictMode/remounts share one exchange; a one-time ticket is never submitted twice. */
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
