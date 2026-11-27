/** 平台与个人模型配置的读写 DTO；apiKey 仅写入路径使用，列表不回显。 */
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
    autoCompactTokenLimit?: number | undefined;
    temperature: number;
}

export interface ModelConfigurationDto {
    revision: number;
    items: ModelDto[];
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
