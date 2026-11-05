/** 带 Bearer 凭证的 JSON HTTP 封装，401 时可选触发一次凭证刷新并重试。 */

import type { AssistantTransportOptions } from "./options.js";
import { AssistantApiError } from "./errors.js";

type JsonObject = Record<string, unknown>;

/**
 * Transport 层共用的低级 HTTP 客户端。
 * 默认假定请求/响应为 JSON；SSE 与 Blob 等场景通过暴露的 fetch / credential 自行组装。
 */
export class HttpClient {
    readonly #baseUrl: string;
    readonly #credential: AssistantTransportOptions["getAccessCredential"];
    readonly #onUnauthenticated: AssistantTransportOptions["onUnauthenticated"];
    readonly #fetch: typeof fetch;

    /** 规范化 API 基址并绑定凭证、401 回调与可注入的 fetch 实现。 */
    constructor(options: AssistantTransportOptions) {
        this.#baseUrl = (options.apiBaseUrl ?? "/api/v1").replace(/\/$/, "");
        this.#credential = options.getAccessCredential;
        this.#onUnauthenticated = options.onUnauthenticated;
        this.#fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
    }

    /**
     * 发起已鉴权的 JSON 请求。
     *
     * @param allowAuthRetry - 为 true 且配置了 onUnauthenticated 时，401 仅重试一次。
     */
    async request<T>(path: string, init: RequestInit = {}, allowAuthRetry = true): Promise<T> {
        const token = await this.#credential();

        const response = await this.#fetch(`${this.#baseUrl}${path}`, {
            ...init,
            headers: {
                authorization: `Bearer ${token}`,
                accept: "application/json",
                // 无 body 时不设 content-type，避免 GET/DELETE 误带 JSON 头。
                ...(init.body === undefined ? {} : { "content-type": "application/json" }),
                // 调用方 headers 最后合并，可覆盖类型或附加平台头（如 x-assistant-mode）。
                ...init.headers,
            },
        });

        // 凭证过期时先交给宿主刷新，再禁止二次 401 重试以免死循环。
        if (response.status === 401 && allowAuthRetry && this.#onUnauthenticated !== undefined) {
            await this.#onUnauthenticated();
            return this.request(path, init, false);
        }

        if (!response.ok) await this.throwResponse(response);

        // 204 无响应体，与 JSON.parse 区分处理。
        if (response.status === 204) return undefined as T;

        return (await response.json()) as T;
    }

    /**
     * 将非 2xx 响应映射为 AssistantApiError。
     * 响应体非 JSON 时使用空对象，仍保留 HTTP status。
     */
    async throwResponse(response: Response): Promise<never> {
        const payload = (await response.json().catch(() => ({}))) as JsonObject;

        throw new AssistantApiError(
            response.status,
            typeof payload["code"] === "string" ? payload["code"] : "HTTP_ERROR",
            typeof payload["message"] === "string" ? payload["message"] : "Request failed.",
            typeof payload["traceId"] === "string" ? payload["traceId"] : undefined,
        );
    }

    /** 已去掉尾部斜杠的 API 根路径，供 SSE/下载等拼接绝对 URL。 */
    get baseUrl() {
        return this.#baseUrl;
    }

    /** 与 request 相同的凭证来源，供需自定义头的 fetch 调用。 */
    get credential() {
        return this.#credential;
    }

    /** 供 SSE、二进制下载等不走 request() 默认 JSON 头的场景使用。 */
    get fetch() {
        return this.#fetch;
    }
}
