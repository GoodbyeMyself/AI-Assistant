/**
 * 已批准 HTTP MCP 端点连接与受限 fetch：主机白名单、HTTPS 策略、
 * DNS 解析 pinning、禁止重定向与 SSRF 目标扩张。
 */

import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { McpToolInvocationError } from "../tool-factory.js";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { McpClientConnection } from "./stdio.js";

export interface ApprovedHttpMcpEndpoint {
    readonly serverId: string;
    readonly endpoint: string;
    readonly allowedHosts: readonly string[];
    /** Explicit local Docker/loopback demo exception; production deployments require HTTPS. */
    readonly localDemoHttp?: boolean;
    readonly managedNetwork?: boolean | undefined;
}

/** 判定地址是否属于可路由的私网范围。 */
function privateAddress(address: string): boolean {
    return (
        /^10\./.test(address) ||
        /^192\.168\./.test(address) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(address) ||
        /^f[cd][0-9a-f]{2}:/i.test(address)
    );
}

/** 本地演示模式额外允许环回地址。 */
function localAddress(address: string): boolean {
    return address === "::1" || /^127\./.test(address) || privateAddress(address);
}

/** 判定是否为可接受的公网单播地址，排除链路本地、CGNAT 与文档网段等。 */
function publicAddress(address: string): boolean {
    if (isIP(address) === 6) return /^[23][0-9a-f]{0,3}:/i.test(address);
    const first = Number(address.split(".")[0]);
    return (
        isIP(address) === 4 &&
        first > 0 &&
        first < 224 &&
        !localAddress(address) &&
        !/^169\.254\./.test(address) &&
        !/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(address) &&
        !/^198\.(18|19)\./.test(address)
    );
}

/** 校验 endpoint URL 与 allowedHosts、传输协议及 credential/query 禁令。 */
export function validateHttpMcpEndpoint(config: ApprovedHttpMcpEndpoint): URL {
    const url = new URL(config.endpoint);
    if (
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !config.allowedHosts.includes(url.host)
    )
        throw new Error(
            "MCP endpoint must match an approved host/port and contain no credentials, query or fragment.",
        );
    if (
        url.protocol !== "https:" &&
        !(url.protocol === "http:" && (config.localDemoHttp || config.managedNetwork))
    )
        throw new Error(
            "MCP HTTP connections require HTTPS unless private HTTP or local demo is allowed.",
        );
    return url;
}

/**
 * 返回绑定单一已批准 origin/path 的 fetch：DNS 解析后 pinning 首地址、
 * 不跟随重定向、限制请求/响应体大小。
 */
export function createRestrictedMcpFetch(
    config: ApprovedHttpMcpEndpoint,
    maxResponseBytes = 1024 * 1024,
): typeof fetch {
    const endpoint = validateHttpMcpEndpoint(config);
    return async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);

        // 只允许与批准 endpoint 完全一致的 origin 与 pathname，禁止 query 换目标。
        if (
            url.origin !== endpoint.origin ||
            url.pathname !== endpoint.pathname ||
            url.search ||
            url.hash
        )
            throw new Error("MCP request target is outside its approved endpoint.");
        request.signal.throwIfAborted();

        const hostname = url.hostname.replace(/^\[|\]$/g, "");
        const addresses = isIP(hostname)
            ? [{ address: hostname, family: isIP(hostname) }]
            : await lookup(hostname, { all: true });

        // 页面登记允许私网；公网目标必须使用 HTTPS。
        const addressAllowed = config.managedNetwork
            ? (address: string) =>
                  privateAddress(address) || (url.protocol === "https:" && publicAddress(address))
            : config.localDemoHttp
              ? localAddress
              : publicAddress;
        if (addresses.length === 0 || addresses.some(({ address }) => !addressAllowed(address)))
            throw new Error("MCP DNS resolution is outside the approved network scope.");

        const address = addresses[0]!;
        const body =
            request.method === "GET" || request.method === "HEAD"
                ? undefined
                : Buffer.from(await request.arrayBuffer());
        if (body !== undefined && body.length > 256 * 1024)
            throw new Error("MCP request is too large.");

        const headers = Object.fromEntries(request.headers.entries());
        return new Promise<Response>((resolve, reject) => {
            const send = url.protocol === "https:" ? httpsRequest : httpRequest;
            const outgoing = send(
                url,
                {
                    method: request.method,
                    headers,
                    family: address.family,
                    signal: request.signal,
                    timeout: 30_000,
                    // 强制使用 DNS 校验通过的首个地址，避免运行时二次解析指向内网。
                    lookup: (_host, _options, callback) =>
                        callback(null, address.address, address.family),
                },
                (incoming) => {
                    const status = incoming.statusCode ?? 500;
                    if (status >= 300 && status < 400) {
                        incoming.destroy();
                        outgoing.destroy();
                        reject(new Error("MCP redirects are forbidden."));
                        return;
                    }

                    const responseHeaders = new Headers();
                    for (const [key, value] of Object.entries(incoming.headers)) {
                        if (value !== undefined)
                            responseHeaders.set(
                                key,
                                Array.isArray(value) ? value.join(", ") : value,
                            );
                    }

                    const chunks: Buffer[] = [];
                    let bytes = 0;
                    incoming.on("data", (chunk: Buffer) => {
                        bytes += chunk.length;
                        if (bytes > maxResponseBytes) {
                            incoming.destroy();
                            outgoing.destroy();
                            reject(new Error("MCP HTTP response is too large."));
                        } else chunks.push(chunk);
                    });
                    incoming.on("error", reject);
                    incoming.on("end", () =>
                        resolve(
                            new Response(
                                status === 204 ||
                                    status === 205 ||
                                    status === 304 ||
                                    request.method === "HEAD"
                                    ? null
                                    : new Uint8Array(Buffer.concat(chunks)),
                                { status, headers: responseHeaders },
                            ),
                        ),
                    );
                },
            );
            outgoing.on("timeout", () =>
                outgoing.destroy(new Error("MCP HTTP request timed out.")),
            );
            outgoing.on("error", reject);
            outgoing.end(body);
        });
    };
}

/** 使用受限 fetch 建立 Streamable HTTP MCP 连接；失败时关闭 client 避免泄漏。 */
export async function connectApprovedHttpMcp(
    config: ApprovedHttpMcpEndpoint,
    token?: () => Promise<string>,
    options?: { personalCredential?: boolean },
): Promise<McpClientConnection> {
    const client = new Client({ name: "assistant-http-host", version: "0.1.0" });
    const restrictedFetch = createRestrictedMcpFetch(config);
    let authenticationRejected = false;
    const transport = new StreamableHTTPClientTransport(validateHttpMcpEndpoint(config), {
        fetch: async (input, init) => {
            const response = await restrictedFetch(input, init);
            // 仅执行通道的个人票证认证拒绝映射为可公开错误。
            if (options?.personalCredential && response.status === 401) {
                authenticationRejected = true;
                await response.body?.cancel();
                throw new McpToolInvocationError("MCP_AUTH_REQUIRED", "业务票证未通过认证。");
            }
            return response;
        },
        ...(token === undefined ? {} : { authProvider: { token } }),
        requestInit: { redirect: "error" },
    });
    try {
        await client.connect(transport, { timeout: 10_000 });
        const protocolEra = client.getProtocolEra();
        if (protocolEra === undefined)
            throw new Error("MCP protocol negotiation did not complete.");
        return { client, serverId: config.serverId, protocolEra, close: () => client.close() };
    } catch (error) {
        await client.close().catch(() => undefined);
        if (
            options?.personalCredential &&
            (authenticationRejected ||
                (error instanceof Error && "code" in error && error.code === "MCP_AUTH_REQUIRED"))
        )
            throw new McpToolInvocationError("MCP_AUTH_REQUIRED", "业务票证未通过认证。");
        throw new Error(`MCP HTTP connection failed for '${config.serverId}'.`);
    }
}
