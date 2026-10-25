import { createHmac } from "node:crypto";
import { z } from "zod";
import {
  connectApprovedHttpMcp,
  createApprovedMcpToolSnapshot,
  createMcpLangChainTools,
  discoverMcpTools,
  validateHttpMcpEndpoint,
  type McpToolApproval,
} from "@assistant/mcp-client-runtime";
import { signMcpWriteApproval } from "./mcp-write-approval.js";
import { requireMcpToolConfirmation } from "../modules/mcp/tool-confirmation.js";
import type { ConfiguredMcpRuntime } from "./mcp-bootstrap.js";

const serverSchema = z
  .object({
    serverId: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
    endpoint: z.string().url(),
    allowedHosts: z.array(z.string().min(1)).min(1),
    localDemoHttp: z.boolean().default(false),
    authentication: z.enum(["local-delegation", "current-user"]).default("local-delegation"),
    approvals: z
      .array(
        z
          .object({
            toolName: z.string().min(1).max(128),
            schemaDigest: z.string().regex(/^[a-f0-9]{64}$/),
            riskLevel: z.enum(["read", "write", "destructive"]),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export function readHttpMcpDeploymentConfig(environment: NodeJS.ProcessEnv) {
  const raw = environment["MCP_HTTP_SERVERS"]?.trim();
  if (!raw) return undefined;
  // This credential issuer is deliberately a local integration mechanism, not an enterprise IdP.
  if (environment["ASSISTANT_LOCAL_DEMO"] !== "true")
    throw new Error(
      "The bundled HTTP MCP credential issuer requires explicit ASSISTANT_LOCAL_DEMO=true.",
    );
  const secret = environment["MCP_DELEGATION_SECRET"];
  if (secret === undefined || secret.length < 64)
    throw new Error("MCP_DELEGATION_SECRET must contain at least 64 characters.");
  const servers = z.array(serverSchema).min(1).parse(JSON.parse(raw));
  if (new Set(servers.map((server) => server.serverId)).size !== servers.length)
    throw new Error("Duplicate HTTP MCP Server id.");
  for (const server of servers) validateHttpMcpEndpoint(server);
  return { servers, secret };
}

function tokenFor(
  secret: string,
  audience: string,
  subject: string,
  tenant: string,
  discovery: boolean,
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: "assistant-local",
      aud: audience,
      sub: subject,
      tenant,
      iat: now,
      exp: now + 60,
      purpose: discovery ? "discovery" : "tool",
    }),
  ).toString("base64url");
  const signature = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${signature}`;
}

/** Each invocation owns an authenticated connection; credentials never cross principals. */
export async function connectApprovedHttpMcps(
  config: NonNullable<ReturnType<typeof readHttpMcpDeploymentConfig>>,
  credentialFor?: (context: {
    principalId: string;
    tenantId: string;
    authorizationRef?: string | undefined;
  }) => Promise<string>,
): Promise<ConfiguredMcpRuntime> {
  const tools: ConfiguredMcpRuntime["tools"][number][] = [];
  const serverStatuses: Record<string, unknown>[] = [];
  const toolStatuses: Record<string, unknown>[] = [];
  const evidenceReaders = new Map<string, NonNullable<ConfiguredMcpRuntime["resolveEvidence"]>>();
  for (const server of config.servers) {
    if (server.authentication === "current-user" && !credentialFor)
      throw new Error("Current-user MCP requires a trusted credential provider.");
    const approvals: McpToolApproval[] = server.approvals.map((approval) => ({
      ...approval,
      serverId: server.serverId,
    }));
    const validate = async (client: Parameters<typeof discoverMcpTools>[0]) => {
      const candidates = await discoverMcpTools(client, { serverId: server.serverId });
      const snapshot = createApprovedMcpToolSnapshot(candidates, approvals);
      if (snapshot.unapproved.length)
        throw new Error(`MCP Server '${server.serverId}' exposes unapproved Tools.`);
      return snapshot;
    };
    const discovery = await connectApprovedHttpMcp(server, () =>
      Promise.resolve(
        tokenFor(config.secret, server.serverId, "platform-discovery", "platform", true),
      ),
    );
    try {
      const snapshot = await validate(discovery.client);
      evidenceReaders.set(server.serverId, async (query, principal) => {
        const approved = snapshot.approved.find(
          (tool) =>
            tool.name === query.toolName &&
            tool.riskLevel === "read" &&
            tool.schemaDigest === query.schemaDigest,
        );
        if (!approved) throw new Error("Evidence tool is no longer approved.");
        const connection = await connectApprovedHttpMcp(server, () =>
          server.authentication === "current-user"
            ? credentialFor!({
                principalId: principal.id,
                tenantId: principal.tenantId,
                authorizationRef: principal.authorizationRef,
              })
            : Promise.resolve(
                tokenFor(config.secret, server.serverId, principal.id, principal.tenantId, false),
              ),
        );
        try {
          await validate(connection.client);
          const result = await connection.client.callTool(
            { name: approved.name, arguments: query.arguments },
            {
              timeout: 15000,
              signal: AbortSignal.timeout(15000),
              toolDefinition: approved.definition,
            },
          );
          if (
            result.isError ||
            !result.structuredContent ||
            typeof result.structuredContent !== "object" ||
            Array.isArray(result.structuredContent) ||
            JSON.stringify(result.structuredContent).length > 262144
          )
            throw new Error("Evidence query denied or unavailable.");
          return result.structuredContent as Record<string, unknown>;
        } finally {
          await connection.close();
        }
      });
      tools.push(
        ...createMcpLangChainTools({
          client: discovery.client,
          approvedTools: snapshot.approved,
          approveWrite: requireMcpToolConfirmation,
          invokeTool: async (request, options, context) => {
            const identity = z
              .object({
                principalId: z.string().min(1),
                tenantId: z.string().min(1),
                runId: z.string().uuid(),
                sessionId: z.string().uuid(),
                authorizationRef: z.string().optional(),
              })
              .parse(context);
            options.signal?.throwIfAborted();
            const connection = await connectApprovedHttpMcp(server, () =>
              server.authentication === "current-user"
                ? credentialFor!(identity)
                : Promise.resolve(
                    tokenFor(
                      config.secret,
                      server.serverId,
                      identity.principalId,
                      identity.tenantId,
                      false,
                    ),
                  ),
            );
            try {
              options.signal?.throwIfAborted();
              await validate(connection.client);
              const writeKey = request._meta?.["com.deep-agents.platform/write-key"];
              const approvedTool = snapshot.approved.find((tool) => tool.name === request.name);
              if (approvedTool?.riskLevel !== "read") {
                if (server.authentication !== "current-user" || typeof writeKey !== "string")
                  throw new Error("Writes require approved current-user delegation.");
                const token = await credentialFor!(identity);
                return await connection.client.callTool(
                  {
                    ...request,
                    _meta: {
                      "com.deep-agents.platform/write-approval": signMcpWriteApproval(
                        config.secret,
                        writeKey,
                        request.name,
                        request.arguments ?? {},
                        token,
                      ),
                    },
                  },
                  options,
                );
              }
              return await connection.client.callTool(request, options);
            } catch {
              throw new Error(`MCP Tool request failed for '${server.serverId}'.`);
            } finally {
              await connection.close();
            }
          },
        }),
      );
      serverStatuses.push({
        serverId: server.serverId,
        status: "ready",
        transport: "streamable-http",
        protocolEra: discovery.protocolEra,
        approvedToolCount: snapshot.approved.length,
        localDemo: true,
      });
      toolStatuses.push(
        ...snapshot.approved.map((tool) => ({
          serverId: tool.serverId,
          name: tool.name,
          schemaDigest: tool.schemaDigest,
          riskLevel: tool.riskLevel,
          status: "approved",
        })),
      );
    } finally {
      await discovery.close();
    }
  }
  if (new Set(tools.map((tool) => tool.name)).size !== tools.length)
    throw new Error("MCP model Tool name conflict.");
  return {
    tools,
    serverStatuses,
    toolStatuses,
    close: () => Promise.resolve(),
    resolveEvidence: async (query, principal) => {
      const read = evidenceReaders.get(query.serverId);
      if (!read) throw new Error("Evidence server is no longer approved.");
      return read(query, principal);
    },
  };
}
