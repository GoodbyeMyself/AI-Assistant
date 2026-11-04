/** 模型模块，负责 src/management 下的实现。 */

import type { ModelDto, ModelInput, ModelConfigurationDto } from "@assistant/contracts";

import type { HttpClient } from "../client/http-client.js";

/** 创建模型客户端。 */
export function createModelsClient(http: HttpClient) {
    return {
        /** 列出模型。 */
        listModels(): Promise<{ items: ModelDto[] }> {
            return http.request("/models");
        },

        /** 获取模型配置。 */
        getModelConfiguration(
            scope: "platform" | "personal" = "platform",
        ): Promise<ModelConfigurationDto> {
            return http.request(
                scope === "personal" ? "/models/personal/configuration" : "/models/configuration",
            );
        },

        /** 保存模型。 */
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

        /** 验证模型。 */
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
