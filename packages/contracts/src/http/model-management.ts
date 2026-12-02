/** 平台与个人模型配置的读写 DTO；apiKey 仅写入路径使用，列表不回显。 */
export interface ModelDto {
    scope?: "platform" | "personal";
    id: string;
    name: string;
    provider: string;
    providerAvailable?: boolean;
    model: string;
    region: string;
    enabled: boolean;
    isDefault: boolean;
    version: number;
    keyConfigured: boolean;
    keySource?: "model" | "provider";
    maxTokens: number;
    autoCompactTokenLimit?: number | undefined;
    temperature: number;
}

export interface ModelConfigurationDto {
    revision: number;
    items: ModelDto[];
    credentials?: ModelProviderCredentialDto[];
}

export interface ModelProviderCredentialDto {
    provider: string;
    region: string;
    name: string;
}

export interface ModelProviderCredentialInput extends ModelProviderCredentialDto {
    revision: number;
    apiKey: string;
}

export interface ModelProviderRecommendationDto {
    id: string;
    label: string;
    regionIds: string[];
    capabilities: Array<"chat" | "tool-calling">;
}

export interface ModelProviderDto {
    id: string;
    version: string;
    name: string;
    description?: string;
    digest: string;
    iconPng?: string;
    models?: ModelProviderRecommendationDto[];
    regions: Array<{ id: string; label: string; baseURL: string }>;
}

export interface ModelProvidersDto {
    revision: number;
    installed: ModelProviderDto[];
    available: ModelProviderDto[];
}

export interface ModelProviderChange {
    action: "install" | "upgrade" | "uninstall";
    id: string;
    revision: number;
    digest: string;
}

/** 当前会话检查点的估算用量与实际生效的压缩阈值。 */
export interface ContextUsageDto {
    estimatedTokens: number;
    autoCompactTokenLimit: number;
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
    autoCompactTokenLimit?: number | undefined;
    temperature: number;
}
