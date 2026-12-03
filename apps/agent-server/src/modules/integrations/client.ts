/** 主服务只向部署指定的运行服务传递获准动作及文本。 */
import { createHash } from "node:crypto";
import { tool, type StructuredToolInterface } from "@langchain/core/tools";
import type {
    IntegrationCatalog,
    IntegrationChange,
    IntegrationToolActionChange,
} from "@assistant/contracts";
import { z } from "zod";
import { ServiceError } from "../../shared/errors.js";

export class IntegrationClient {
    constructor(
        private readonly endpoint: URL,
        private readonly token: string,
        readonly callbackEnabled = false,
    ) {}

    /** 读取成对配置，禁止使用任意请求地址或重定向。 */
    static fromEnvironment(env: NodeJS.ProcessEnv) {
        const address = env["INTEGRATION_RUNNER_URL"];
        const token = env["INTEGRATION_RUNNER_TOKEN"];
        if (!address && !token) return undefined;
        if (!address || !token || token.length < 32)
            throw new Error("Integration runner URL and token are required.");
        const url = new URL(address);
        if (
            !["http:", "https:"].includes(url.protocol) ||
            url.username ||
            url.password ||
            url.pathname !== "/" ||
            url.search ||
            url.hash
        )
            throw new Error("Invalid integration runner URL.");
        return new IntegrationClient(url, token, env["INTEGRATION_CALLBACK_ENABLED"] === "true");
    }

    /** 固定服务间路径，隐藏运行服务的内部异常。 */
    private async request<T>(
        path: "/catalog" | "/change" | "/invoke" | "/active-tools",
        input?: object,
        signal?: AbortSignal,
    ): Promise<T> {
        const deadline = AbortSignal.timeout(35000);
        let result;
        try {
            result = await fetch(new URL(path, this.endpoint), {
                method: input ? "POST" : "GET",
                headers: {
                    authorization: `Bearer ${this.token}`,
                    "content-type": "application/json",
                },
                ...(input ? { body: JSON.stringify(input) } : {}),
                redirect: "error",
                signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
            });
        } catch {
            throw new ServiceError("INTEGRATIONS_UNAVAILABLE", "集成运行服务暂不可用。", 503);
        }
        if (!result.ok) {
            await result.body?.cancel();
            if (result.status === 409)
                throw new ServiceError(
                    "INTEGRATION_CONFLICT",
                    "制品或安装状态已变化，请刷新后重试。",
                    409,
                );
            throw new ServiceError(
                "INTEGRATION_FAILED",
                "集成操作失败，请检查制品及运行服务。",
                502,
            );
        }
        return (await result.json()) as T;
    }

    /** 获取已安装及可安装元数据，响应不含代码。 */
    catalog() {
        return this.request<IntegrationCatalog>("/catalog");
    }

    /** 由已经鉴权的入口写入平台操作者标识。 */
    change(change: IntegrationChange | IntegrationToolActionChange, actor: string) {
        return this.request<{ revision: number }>("/change", { ...change, actor });
    }

    /** 将扩展返回值约束为普通 Run 消息。 */
    async callback(id: string, text: string, signal: AbortSignal) {
        const result = await this.request<unknown>(
            "/invoke",
            { id, kind: "extension", action: "callback", text },
            signal,
        );
        const parsed = z
            .object({ message: z.string().trim().min(1).max(8000) })
            .strict()
            .safeParse(result);
        if (!parsed.success)
            throw new ServiceError("INTEGRATION_FAILED", "扩展回调返回了无效消息。", 502);
        return parsed.data.message;
    }

    /** 随 Run 创建工具快照并用摘要固定各工具的已安装版本。 */
    async tools() {
        const { installed } =
            await this.request<Pick<IntegrationCatalog, "installed">>("/active-tools");
        const tools: StructuredToolInterface[] = installed.flatMap((pkg) =>
            pkg.actions
                .filter(({ id }) => !pkg.disabledActions?.includes(id))
                .map((action) => {
                    const name =
                        "integration_" +
                        createHash("sha256")
                            .update(pkg.id + "/" + action.id)
                            .digest("hex")
                            .slice(0, 20);
                    return tool(
                        async ({ text }, runtime) => ({
                            // 插件输出只作为普通结果传给模型，不能成为平台 Evidence 或宿主动作。
                            result: await this.request(
                                "/invoke",
                                {
                                    id: pkg.id,
                                    kind: "tool",
                                    digest: pkg.digest,
                                    action: action.id,
                                    text,
                                },
                                runtime.signal instanceof AbortSignal ? runtime.signal : undefined,
                            ),
                        }),
                        {
                            name,
                            description: `${pkg.name} / ${action.name}：${action.description}`,
                            schema: z.object({ text: z.string().max(8000) }),
                        },
                    );
                }),
        );
        const version =
            installed.length === 0
                ? ""
                : createHash("sha256")
                      .update(
                          installed
                              .map(({ digest, disabledActions }) =>
                                  disabledActions?.length
                                      ? digest + "/" + disabledActions.join(",")
                                      : digest,
                              )
                              .sort()
                              .join(":"),
                      )
                      .digest("hex");
        return { tools, version };
    }
}
