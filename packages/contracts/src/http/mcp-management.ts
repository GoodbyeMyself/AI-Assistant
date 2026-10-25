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
}

export interface McpConnectionDto {
  serverId: string;
  name: string;
  endpoint: string;
  authProfileId: string;
  authentication: string;
  enabled: boolean;
  status: string;
  approvals: McpApprovalDto[];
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
