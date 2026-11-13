/** MCP 连接、审批、Skill 发现与管理 API 的 TypeScript DTO（无 Zod，由 agent-server 映射）。 */
export interface McpApprovalDto {
    toolName: string;
    schemaDigest: string;
    riskLevel: "read" | "write" | "destructive";
}

export interface McpAuthProfileDto {
    id: string;
    label: string;
    origin: string;
    authentication: string;
}

export interface McpConnectionInput {
    revision: number;
    serverId: string;
    name: string;
    endpoint: string;
    authProfileId: string;
    /** 显式服务/个人 token 模式的票证；current-user 必须走本人业务绑定。 */
    token?: string;
    discoveryToken?: string;
}

export interface McpConnectionDto {
    tokenConfigured?: boolean;
    discoveryTokenConfigured?: boolean;
    serverId: string;
    name: string;
    endpoint: string;
    authProfileId: string;
    authentication: string;
    enabled: boolean;
    status: string;
    /** 最近一次连接失败的受控错误码；用于区分部署配置缺失与网络故障。 */
    errorCode?: string;
    approvals: McpApprovalDto[];
    skillApproval?: { catalogDigest: string; skillNames?: string[] } | null;
}

export interface McpSkillReview {
    catalogDigest: string;
    skills: {
        name: string;
        description: string;
        tools: string[];
        files: { path: string; digest: string; text: string }[];
    }[];
}

export interface McpSkillDiscoveryDto extends McpSkillReview {
    discoveryId: string;
    revision: number;
    testedAt: string;
    approvedNames: string[];
    blockedNames: string[];
}

export interface McpConfigurationDto {
    revision: number;
    persistence: "postgres" | "memory";
    connections: McpConnectionDto[];
    authProfiles: McpAuthProfileDto[];
}

export interface McpDiscoveryDto {
    discoveryId: string;
    revision: number;
    testedAt: string;
    tools: (McpApprovalDto & {
        description: string;
        inputSchema: Record<string, unknown>;
        outputSchema: Record<string, unknown>;
        approved: boolean;
    })[];
}
