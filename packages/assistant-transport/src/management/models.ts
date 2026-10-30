import type { ModelDto, ModelInput, ModelConfigurationDto } from "@assistant/contracts";

import type { HttpClient } from "../client/http-client.js";

export function createModelsClient(http: HttpClient) {
  return {
    listModels(): Promise<{ items: ModelDto[] }> {
      return http.request("/models");
    },

    getModelConfiguration(): Promise<ModelConfigurationDto> {
      return http.request("/models/configuration");
    },

    saveModel(input: ModelInput, edit = false): Promise<ModelConfigurationDto> {
      return http.request(
        "/models/configuration" + (edit ? "/" + encodeURIComponent(input.id) : ""),
        { method: edit ? "PUT" : "POST", body: JSON.stringify(input) },
      );
    },

    testModel(id: string, revision: number): Promise<{ ok: boolean; message: string }> {
      return http.request("/models/configuration/" + encodeURIComponent(id) + "/test", {
        method: "POST",
        body: JSON.stringify({ revision }),
      });
    },
  };
}
