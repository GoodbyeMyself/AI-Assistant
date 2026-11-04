/** HTTP 请求与可信身份处理；本文件实现 model-management.ts。 */

export interface ModelDto {
    scope?: "platform" | "personal";
    id: string;
    name: string;
    provider: "deepseek" | "qwen";
    model: string;
    region: "cn" | "intl" | "us";
    enabled: boolean;
    isDefault: boolean;
    version: number;
    keyConfigured: boolean;
    maxTokens: number;
    temperature: number;
}

export interface ModelConfigurationDto {
    revision: number;
    items: ModelDto[];
}

export interface ModelInput {
    revision: number;
    id: string;
    name: string;
    provider: ModelDto["provider"];
    model: string;
    region: ModelDto["region"];
    apiKey?: string;
    enabled: boolean;
    isDefault: boolean;
    maxTokens: number;
    temperature: number;
}
