/** Agent Server 进程入口：读环境、装配应用并监听 HTTP。 */

import { platformAccountsConfigSchema } from "./modules/identity/accounts/config.js";
import { readOperationsConfig, readTraceKeyring } from "./modules/traces/operations/config.js";
import { readTraceRetentionDays } from "./modules/traces/governance/retention.js";
import { readFileSync } from "node:fs";
import {
    loadApprovedPlatformExtensions,
    readPlatformExtensionDeploymentConfig,
} from "@assistant/platform-extension-runtime";
import type { FilesystemPermission } from "deepagents";

import { createAgentApplication } from "./composition/create-application.js";
import {
    connectApprovedDevelopmentMcps,
    readDevelopmentMcpDeploymentConfig,
} from "./composition/mcp-bootstrap.js";
import { importInstalledPlatformExtension } from "./composition/platform-extension-bootstrap.js";
import { createNodeHttpServer } from "./http/node-http.js";
import { readAttachmentConfiguration } from "./modules/attachments/config.js";
import { HttpProfileIdentityProvider } from "./modules/identity/http-profile-identity.js";
import { IntegrationClient } from "./modules/integrations/client.js";

/** 读取 trim 后的环境变量；空串视为未配置。 */
function envValue(name: string): string | undefined {
    const value = process.env[name]?.trim();
    return value === undefined || value.length === 0 ? undefined : value;
}

const port = Number(process.env["SERVER_PORT"] ?? "3000");
const host = process.env["SERVER_HOST"] ?? "127.0.0.1";
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("SERVER_PORT must be an integer between 1 and 65535.");
}
const developmentMcpConfig = readDevelopmentMcpDeploymentConfig(process.env, process.execPath);
const accountsFile = envValue("PLATFORM_ACCOUNTS_CONFIG_FILE");
const platformAccounts = accountsFile
    ? platformAccountsConfigSchema.parse(JSON.parse(readFileSync(accountsFile, "utf8")))
    : undefined;
if (platformAccounts && developmentMcpConfig)
    throw new Error(
        "Platform accounts require governed HTTP MCP connections; development stdio is not supported.",
    );
const identityFile = envValue("IDENTITY_HTTP_CONFIG_FILE");
const identity =
    identityFile === undefined
        ? undefined
        : new HttpProfileIdentityProvider(JSON.parse(readFileSync(identityFile, "utf8")));
const mcpRuntime =
    developmentMcpConfig === undefined
        ? undefined
        : await connectApprovedDevelopmentMcps(developmentMcpConfig);
const extensionConfig = readPlatformExtensionDeploymentConfig(process.env);
const localSkillDirectory = envValue("PLATFORM_SKILLS_DIR");
const extensionRuntime =
    extensionConfig === undefined && localSkillDirectory === undefined
        ? undefined
        : await loadApprovedPlatformExtensions(
              extensionConfig ?? [],
              importInstalledPlatformExtension,
              localSkillDirectory,
          ).catch(async (error: unknown) => {
              await mcpRuntime?.close();
              throw error;
          });
const tools = [...(mcpRuntime?.tools ?? []), ...(extensionRuntime?.tools ?? [])];
const toolNames = new Set<string>();
for (const tool of tools) {
    if (toolNames.has(tool.name)) {
        await Promise.all([mcpRuntime?.close(), extensionRuntime?.close()]);
        throw new Error(`Model Tool name conflict for '${tool.name}'.`);
    }
    toolNames.add(tool.name);
}
const skillPermissions: readonly FilesystemPermission[] = [
    { operations: ["read"], paths: ["/skills", "/skills/**"], mode: "allow" },
    { operations: ["read"], paths: ["/**"], mode: "deny" },
    { operations: ["write"], paths: ["/**"], mode: "deny" },
];
const traceKeyring = readTraceKeyring(process.env);
const integrations = IntegrationClient.fromEnvironment(process.env);
const integrationOptions = integrations ? { integrations } : {};
const application = await createAgentApplication({
    ...(platformAccounts ? { platformAccounts } : {}),
    attachments: readAttachmentConfiguration(process.env),
    traceOperations: readOperationsConfig(process.env),
    traceRetentionDays: readTraceRetentionDays(process.env),
    ...(traceKeyring ? { traceEncryptionKey: traceKeyring } : {}),
    ...(developmentMcpConfig === undefined
        ? {
              managedMcp: {
                  environment: process.env,
                  ...(identity
                      ? {
                            credentialFor: (
                                context: Parameters<typeof identity.credentialFor>[0],
                            ) => identity.credentialFor(context),
                        }
                      : {}),
              },
          }
        : {}),
    ...(identity === undefined ? {} : { identity }),
    ...(mcpRuntime?.resolveEvidence === undefined
        ? {}
        : { resolveMcpEvidence: mcpRuntime.resolveEvidence }),
    managedModels: { environment: process.env },
    memoryEnvironment: process.env,
    ...integrationOptions,
    ...(envValue("DATABASE_URL") === undefined ? {} : { databaseUrl: envValue("DATABASE_URL")! }),
    ...(tools.length === 0 ? {} : { tools }),
    ...(mcpRuntime === undefined
        ? {}
        : { mcpServers: mcpRuntime.serverStatuses, mcpTools: mcpRuntime.toolStatuses }),
    ...(extensionRuntime === undefined ? {} : { platformExtensions: extensionRuntime.statuses }),
    ...(extensionRuntime?.workspaceRoot === undefined
        ? {}
        : {
              workspaceRoot: extensionRuntime.workspaceRoot,
              skills: [...extensionRuntime.skills],
              permissions: skillPermissions,
          }),
}).catch(async (error: unknown) => {
    await Promise.all([mcpRuntime?.close(), extensionRuntime?.close()]);
    throw error;
});
const server = createNodeHttpServer(application.handler);
let disposed = false;

/** 释放当前状态。 */
async function dispose(): Promise<void> {
    if (disposed) return;
    disposed = true;
    await Promise.all([application.dispose(), mcpRuntime?.close(), extensionRuntime?.close()]);
}

/** 触发优雅关闭；失败时记录错误并设置 exitCode。 */
function disposeSafely(): void {
    void dispose().catch((error: unknown) => {
        console.error("Agent Server shutdown failed.", error);
        process.exitCode = 1;
    });
}
server.once("close", disposeSafely);
server.once("error", (error) => {
    console.error("Agent Server failed.", error);
    process.exitCode = 1;
    disposeSafely();
});
server.listen(port, host, () =>
    console.log(
        `Agent Server listening for deployment '${process.env["DEPLOYMENT_ID"] ?? "local"}' on http://${host}:${port}` +
            (application.mcpManagement !== undefined
                ? " with administrator-managed MCP connections"
                : mcpRuntime === undefined
                  ? " without MCP Servers"
                  : " with configuration-managed MCP connections") +
            (extensionRuntime === undefined
                ? " without Platform Extensions"
                : ` with Platform Extensions '${extensionRuntime.statuses.map((item) => String(item["id"])).join(", ")}'`),
    ),
);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
        server.close();
        server.closeAllConnections();
        disposeSafely();
    });
}
