/** HTTP 请求与可信身份处理；本文件实现 mcp-management.ts。 */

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
    /** Personal connection token; never returned in configuration DTOs. */
    token?: string;
}

export interface McpConnectionDto {
    tokenConfigured?: boolean;
    serverId: string;
    name: string;
    endpoint: string;
    authProfileId: string;
    authentication: string;
    enabled: boolean;
    status: string;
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
