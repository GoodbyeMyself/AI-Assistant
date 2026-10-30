import type { AssistantTransportOptions } from "./options.js";
import { AssistantApiError } from "./errors.js";

type JsonObject = Record<string, unknown>;

export class HttpClient {
  readonly #baseUrl: string;
  readonly #credential: AssistantTransportOptions["getAccessCredential"];
  readonly #onUnauthenticated: AssistantTransportOptions["onUnauthenticated"];
  readonly #fetch: typeof fetch;
  constructor(options: AssistantTransportOptions) {
    this.#baseUrl = (options.apiBaseUrl ?? "/api/v1").replace(/\/$/, "");
    this.#credential = options.getAccessCredential;
    this.#onUnauthenticated = options.onUnauthenticated;
    this.#fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
  }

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

  async throwResponse(response: Response): Promise<never> {
    const payload = (await response.json().catch(() => ({}))) as JsonObject;
    throw new AssistantApiError(
      response.status,
      typeof payload["code"] === "string" ? payload["code"] : "HTTP_ERROR",
      typeof payload["message"] === "string" ? payload["message"] : "Request failed.",
      typeof payload["traceId"] === "string" ? payload["traceId"] : undefined,
    );
  }
  get baseUrl() {
    return this.#baseUrl;
  }
  get credential() {
    return this.#credential;
  }
  get fetch() {
    return this.#fetch;
  }
}
