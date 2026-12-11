/** 向 Agent Server 申请 embed ticket 与独立页 Web handoff，并规范化 iframe Origin。 */

import type { IframeAssistantHostOptions } from "./types.js";

/** 解析 URL 并返回 HTTP(S) origin；非 HTTP(S) 协议直接拒绝挂载。 */
export function canonicalOrigin(value: string): string {
    const url = new URL(value, location.href);
    if (!/^https?:$/.test(url.protocol)) throw new Error("Assistant iframe must use HTTP(S).");
    return url.origin;
}

/** 向 Agent Server 申请面向 `targetOrigin` 的短期 embed ticket（Cookie 或 Bearer）。 */
export async function createEmbedTicket(
    options: IframeAssistantHostOptions,
    targetOrigin: string,
): Promise<string> {
    const response = await fetch(new URL(options.ticketEndpoint, location.href), {
        method: "POST",
        credentials: "include",
        headers: {
            accept: "application/json",
            "content-type": "application/json",
            ...(options.accessToken === undefined
                ? {}
                : { authorization: `Bearer ${options.accessToken}` }),
        },
        body: JSON.stringify({ targetOrigin }),
    });
    if (!response.ok) throw new Error("Assistant embed ticket request failed.");

    const payload = (await response.json()) as { ticket?: unknown };
    if (typeof payload.ticket !== "string") throw new Error("Assistant embed ticket is missing.");
    return payload.ticket;
}

/**
 * 申请独立 Web 页一次性 handoff 码（opaque，非宿主 access token）；
 * 未部署 web-tickets 端点时返回 undefined，仍可使用普通独立页链接。
 */
export async function createWebHandoff(
    options: IframeAssistantHostOptions,
    targetOrigin: string,
): Promise<string | undefined> {
    const endpoint = new URL(options.ticketEndpoint, location.href);
    if (!endpoint.pathname.endsWith("/embed/tickets"))
        throw new Error(
            "Configure an embed ticket endpoint ending in /embed/tickets for Web login.",
        );

    endpoint.pathname = endpoint.pathname.replace(/\/embed\/tickets$/, "/embed/web-tickets");

    const response = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        redirect: "error",
        cache: "no-store",
        headers: {
            "content-type": "application/json",
            ...(options.accessToken === undefined
                ? {}
                : { authorization: `Bearer ${options.accessToken}` }),
        },
        body: JSON.stringify({ targetOrigin }),
    });

    // 未开通平台账号的部署保留普通独立页链接，不强制 handoff。
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error("无法建立 Web 登录交接，请重试或直接登录独立助手。");

    const payload = (await response.json()) as { ticket?: unknown };
    if (typeof payload.ticket !== "string" || !/^[a-f0-9]{64}$/.test(payload.ticket))
        throw new Error("Web 登录交接返回无效。");
    return payload.ticket;
}
