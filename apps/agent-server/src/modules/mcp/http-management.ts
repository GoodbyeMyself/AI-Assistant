/** MCP HTTP 配置与管理发现：校验批准目标，独立解析管理凭据并关闭发现连接。 */
import { createHmac } from "node:crypto";
import { z } from "zod";
import {
    connectApprovedHttpMcp,
    createApprovedMcpToolSnapshot,
    discoverMcpTools,
    reviewMcpSkills,
    validateHttpMcpEndpoint,
} from "@assistant/mcp-client-runtime";
import { ServiceError } from "../../shared/errors.js";

const serverSchema = z
    .object({
        serverId: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
        name: z.string().trim().min(1).max(100).optional(),
        enabled: z.boolean().default(true),
        endpoint: z.string().url(),
        allowedHosts: z.array(z.string().min(1)).min(1),
        localDemoHttp: z.boolean().default(false),
        managedNetwork: z.boolean().optional(),
        authentication: z
            .enum(["local-delegation", "current-user", "bearer", "none"])
            .default("none"),
        bearerTokenEnv: z
            .string()
            .regex(/^[A-Z][A-Z0-9_]{0,99}$/)
            .optional(),
        discoveryTokenEnv: z
            .string()
            .regex(/^[A-Z][A-Z0-9_]{0,99}$/)
            .optional(),
        requireWriteProof: z.boolean().optional(),
        approvals: z.array(
            z
                .object({
                    toolName: z.string().min(1).max(128),
                    schemaDigest: z.string().regex(/^[a-f0-9]{64}$/),
                    riskLevel: z.enum(["read", "write", "destructive"]),
                })
                .strict(),
        ),
        skillApproval: z
            .object({
                catalogDigest: z.string().regex(/^[a-f0-9]{64}$/),
                skillNames: z
                    .array(
                        z
                            .string()
                            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
                            .max(64),
                    )
                    .min(1)
                    .max(32)
                    .refine(
                        (names) => new Set(names).size === names.length,
                        "Duplicate Skill names.",
                    )
                    .optional(),
            })
            .strict()
            .nullable()
            .optional(),
    })
    .strict();

/** 读取并校验 MCP_HTTP_SERVERS JSON 配置。 */
export function readHttpMcpDeploymentConfig(environment: NodeJS.ProcessEnv) {
    const raw = environment["MCP_HTTP_SERVERS"]?.trim();
    if (!raw) return undefined;
    const servers = z.array(serverSchema).parse(JSON.parse(raw));
    const localIssuer = servers.some(
        (server) => server.enabled && server.authentication === "local-delegation",
    );
    if (
        (localIssuer || servers.some((server) => server.localDemoHttp)) &&
        environment["ASSISTANT_LOCAL_DEMO"] !== "true"
    )
        throw new Error(
            "The bundled HTTP MCP credential issuer requires explicit ASSISTANT_LOCAL_DEMO=true.",
        );
    const secret = environment["MCP_DELEGATION_SECRET"] ?? "";
    if (localIssuer && secret.length < 64)
        throw new Error("MCP_DELEGATION_SECRET must contain at least 64 characters.");
    if (new Set(servers.map((server) => server.serverId)).size !== servers.length)
        throw new Error("Duplicate HTTP MCP Server id.");
    for (const server of servers) {
        validateHttpMcpEndpoint(server);
        if (server.enabled && server.authentication === "bearer" && !server.bearerTokenEnv)
            throw new Error("Bearer MCP requires an environment credential reference.");
    }
    return { servers, secret };
}

/** 为 local-delegation 或发现流程签发短期 HS256 JWT（audience 绑定 serverId）。 */
export function tokenFor(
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
    const signature = createHmac("sha256", secret)
        .update(`${header}.${payload}`)
        .digest("base64url");
    return `${header}.${payload}.${signature}`;
}

export type HttpMcpConfiguration = NonNullable<ReturnType<typeof readHttpMcpDeploymentConfig>> & {
    readManagementCredential?: (serverId: string) => Promise<string>;
    credentialRevision?: number;
    readCredential?: (
        serverId: string,
        identity?: { principalId: string; tenantId: string },
    ) => Promise<string>;
};
export type HttpMcpServer = HttpMcpConfiguration["servers"][number];

/** 管理通道独立取凭据，current-user 缺少配置时失败关闭。 */
export function managementCredential(config: HttpMcpConfiguration, server: HttpMcpServer) {
    const environment = (name: string | undefined) => {
        const value = name ? process.env[name]?.trim() : undefined;
        if (!value || value.length > 16384 || /[\r\n]/.test(value))
            throw new ServiceError("MCP_MANAGEMENT_AUTH_REQUIRED", "管理发现凭据未配置。", 403);
        return Promise.resolve(value);
    };
    if (server.authentication === "none") return undefined;
    if (server.authentication === "current-user")
        return () =>
            config.readManagementCredential
                ? config.readManagementCredential(server.serverId)
                : environment(server.discoveryTokenEnv);
    if (server.discoveryTokenEnv) return () => environment(server.discoveryTokenEnv);
    if (server.authentication === "bearer")
        return () =>
            config.readCredential
                ? config.readCredential(server.serverId)
                : environment(server.bearerTokenEnv);
    return () =>
        Promise.resolve(
            tokenFor(config.secret, server.serverId, "platform-discovery", "platform", true),
        );
}

/** 仅做工具/Skill 发现：建立连接、执行 read 回调后立即关闭，不调用业务 Tool。 */
export async function withDiscoveryConnection<T>(
    config: HttpMcpConfiguration,
    read: (client: Awaited<ReturnType<typeof connectApprovedHttpMcp>>["client"]) => Promise<T>,
) {
    const server = config.servers[0];
    if (!server || config.servers.length !== 1)
        throw new Error("One discovery target is required.");

    const token = managementCredential(config, server);
    // Resolve trusted credentials before transport setup so missing authorization
    // remains an actionable service error instead of a generic network failure.
    const resolvedToken = token ? await token() : undefined;
    const connection = await connectApprovedHttpMcp(
        server,
        resolvedToken === undefined ? undefined : () => Promise.resolve(resolvedToken),
    );
    try {
        return await read(connection.client);
    } finally {
        await connection.close();
    }
}

/** 对单一已配置连接执行 Tool 列表发现（管理员测试连接用）。 */
export async function discoverHttpMcpConnection(config: HttpMcpConfiguration) {
    return withDiscoveryConnection(config, async (client) => {
        const server = config.servers[0]!;
        const tools = await discoverMcpTools(client, {
            serverId: server.serverId,
            timeoutMs: 5000,
        });
        if (tools.length > 200) throw new Error("Too many MCP tools.");
        return tools;
    });
}

/** 发现 MCP 上发布的 Skills 并完成与已批准 Tool 快照的契约审查。 */
export async function discoverHttpMcpSkills(config: HttpMcpConfiguration) {
    return withDiscoveryConnection(config, async (client) => {
        const server = config.servers[0]!;
        const tools = await discoverMcpTools(client, {
            serverId: server.serverId,
            timeoutMs: 5000,
        });
        if (tools.length > 200) throw new Error("Too many MCP tools.");
        createApprovedMcpToolSnapshot(
            tools,
            server.approvals.map((approval) => ({ ...approval, serverId: server.serverId })),
        );
        return reviewMcpSkills({
            client,
            serverId: server.serverId,
            endpoint: server.endpoint,
            tools,
        });
    });
}
