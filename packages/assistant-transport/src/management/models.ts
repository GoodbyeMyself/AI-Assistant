/** 平台与个人模型配置的 REST 客户端。 */

import type {
    ModelDto,
    ModelInput,
    ModelConfigurationDto,
    ModelProvidersDto,
    ModelProviderChange,
    ModelProviderCredentialInput,
} from "@assistant/contracts";

import type { HttpClient } from "../client/http-client.js";

/** 创建绑定 HttpClient 的模型 API 门面。 */
export function createModelsClient(http: HttpClient) {
    return {
        /** 列出平台模型目录（供 Shell 与管理台选型）。 */
        listModels(): Promise<{ items: ModelDto[] }> {
            return http.request("/models");
        },

        /** 读取供应商制品目录和当前激活状态。 */
        getModelProviders(): Promise<ModelProvidersDto> {
            return http.request("/models/providers");
        },

        /** 执行一次带修订号的供应商生命周期操作。 */
        changeModelProvider(input: ModelProviderChange): Promise<void> {
            return http.request("/models/providers", {
                method: "POST",
                body: JSON.stringify(input),
            });
        },

        /** 保存当前管理作用域中的供应商地域凭据。 */
        saveModelProviderCredential(
            input: ModelProviderCredentialInput,
            scope: "platform" | "personal" = "platform",
        ): Promise<ModelConfigurationDto> {
            return http.request(
                scope === "personal"
                    ? "/models/personal/provider-credentials"
                    : "/models/provider-credentials",
                {
                    method: "POST",
                    body: JSON.stringify(input),
                },
            );
        },

        /** 读取 platform 或 personal 维度的模型配置集合。 */
        getModelConfiguration(
            scope: "platform" | "personal" = "platform",
        ): Promise<ModelConfigurationDto> {
            return http.request(
                scope === "personal" ? "/models/personal/configuration" : "/models/configuration",
            );
        },

        /**
         * 新建或更新单条模型配置。
         * edit 为 true 时对 input.id 发 PUT，否则 POST 到集合路径。
         */
        saveModel(
            input: ModelInput,
            edit = false,
            scope: "platform" | "personal" = "platform",
        ): Promise<ModelConfigurationDto> {
            return http.request(
                (scope === "personal"
                    ? "/models/personal/configuration"
                    : "/models/configuration") + (edit ? "/" + encodeURIComponent(input.id) : ""),
                { method: edit ? "PUT" : "POST", body: JSON.stringify(input) },
            );
        },

        /** 对指定 id 与 revision 发起连通性/凭证校验。 */
        testModel(
            id: string,
            revision: number,
            scope: "platform" | "personal" = "platform",
        ): Promise<{ ok: boolean; message: string }> {
            return http.request(
                (scope === "personal"
                    ? "/models/personal/configuration/"
                    : "/models/configuration/") +
                    encodeURIComponent(id) +
                    "/test",
                {
                    method: "POST",
                    body: JSON.stringify({ revision }),
                },
            );
        },
    };
}
