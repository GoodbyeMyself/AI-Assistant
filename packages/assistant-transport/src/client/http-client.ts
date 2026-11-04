/** HTTP客户端模块，负责 src/client 下的实现。 */

import type { AssistantTransportOptions } from "./options.js";
import { AssistantApiError } from "./errors.js";

type JsonObject = Record<string, unknown>;

export class HttpClient {
    readonly #baseUrl: string;
    readonly #credential: AssistantTransportOptions["getAccessCredential"];
    readonly #onUnauthenticated: AssistantTransportOptions["onUnauthenticated"];
    readonly #fetch: typeof fetch;

    /** 初始化实例依赖与状态。 */
    constructor(options: AssistantTransportOptions) {
        this.#baseUrl = (options.apiBaseUrl ?? "/api/v1").replace(/\/$/, "");
        this.#credential = options.getAccessCredential;
        this.#onUnauthenticated = options.onUnauthenticated;
        this.#fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
    }

    /** 请求当前状态。 */
    async request<T>(path: string, init: RequestInit = {}, allowAuthRetry = true): Promise<T> {
        const token = await this.#credential();
        const response = await this.#fetch(`${this.#baseUrl}${path}`, {
            ...init,
            headers: {
                authorization: `Bearer ${token}`,
                accept: "application/json",
                ...(init.body === undefined ? {} : { "content-type": "application/json" }),
                ...init.headers,
            },
        });
        if (response.status === 401 && allowAuthRetry && this.#onUnauthenticated !== undefined) {
            await this.#onUnauthenticated();
            return this.request(path, init, false);
        }
        if (!response.ok) await this.throwResponse(response);
        if (response.status === 204) return undefined as T;
        return (await response.json()) as T;
    }

    /** 提供throw响应。 */
    async throwResponse(response: Response): Promise<never> {
        const payload = (await response.json().catch(() => ({}))) as JsonObject;
        throw new AssistantApiError(
            response.status,
            typeof payload["code"] === "string" ? payload["code"] : "HTTP_ERROR",
            typeof payload["message"] === "string" ? payload["message"] : "Request failed.",
            typeof payload["traceId"] === "string" ? payload["traceId"] : undefined,
        );
    }

    /** 提供base地址。 */
    get baseUrl() {
        return this.#baseUrl;
    }

    /** 提供credential。 */
    get credential() {
        return this.#credential;
    }

    /** 请求当前状态。 */
    get fetch() {
        return this.#fetch;
    }
}
