/** AUTH-102 开发环境只读配置检查；不启动应用、写入数据库或读取旧业务票证。 */

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { McpConnectionService } from "../modules/mcp/connection-service.js";
import type {
    McpConnectionRepository,
    McpRegistryState,
} from "../modules/mcp/connection-repository.js";
import {
    inspectAuthConfigurationPreflight,
    type AuthPreflightInput,
} from "../modules/identity/auth-configuration-preflight.js";

/** 在只读快照内检查平台管理员、运行状态及新配置，异常时回滚释放连接。 */
export async function collectAuthConfigurationPreflight(
    pool: Pick<Pool, "connect">,
    environment: NodeJS.ProcessEnv,
) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        await client.query("SET LOCAL statement_timeout = '5000'");
        const tableResult = await client.query<{
            accounts: string | null;
            runs: string | null;
            registry: string | null;
        }>(`SELECT
            to_regclass('assistant.platform_accounts') AS accounts,
            to_regclass('assistant.runs') AS runs,
            to_regclass('assistant.mcp_configuration') AS registry`);
        const tables = tableResult.rows[0]!;
        const missingTables = Object.entries(tables)
            .filter(([, value]) => !value)
            .map(([key]) => key);
        const adminCount = tables.accounts
            ? Number(
                  (
                      await client.query<{ count: number }>(
                          "SELECT count(*)::int AS count FROM assistant.platform_accounts WHERE role='admin' AND NOT disabled",
                      )
                  ).rows[0]?.count ?? 0,
              )
            : 0;
        const runs = tables.runs
            ? ((
                  await client.query<{ active: number; interrupted: number }>(
                      "SELECT count(*) FILTER (WHERE status IN ('queued','running'))::int AS active, count(*) FILTER (WHERE status='interrupted')::int AS interrupted FROM assistant.runs",
                  )
              ).rows[0] ?? { active: 0, interrupted: 0 })
            : { active: 0, interrupted: 0 };
        const stored = tables.registry
            ? (
                  await client.query<{ record: McpRegistryState }>(
                      "SELECT jsonb_build_object('revision',revision,'profiles',record->'profiles','connections',record->'connections') AS record FROM assistant.mcp_configuration WHERE id='deployment'",
                  )
              ).rows[0]?.record
            : undefined;
        const state: McpRegistryState = {
            revision: stored?.revision ?? 0,
            profiles: stored?.profiles ?? [],
            connections: stored?.connections ?? [],
        };
        // 只读适配直接使用实际查询结果，不调用会建表的生产仓储初始化方法。
        const refuseWrite = () => Promise.reject(new Error("Read-only preflight cannot write"));
        const repository: McpConnectionRepository = {
            persistence: "postgres",
            initialize: () => Promise.resolve(state),
            save: refuseWrite,
            auditProtectionRead: refuseWrite,
        };
        const management = new McpConnectionService(repository, environment, () => undefined);
        await management.initialize();
        const profiles: AuthPreflightInput["profiles"][number][] = [];
        const identityFile = environment["IDENTITY_HTTP_CONFIG_FILE"];
        if (identityFile)
            profiles.push({
                location: "host",
                value: JSON.parse(readFileSync(identityFile, "utf8")) as unknown,
            });
        const accountFile = environment["PLATFORM_ACCOUNTS_CONFIG_FILE"];
        if (accountFile) {
            const config = JSON.parse(readFileSync(accountFile, "utf8")) as {
                mcpAccounts?: { identity: unknown }[];
            };
            for (const provider of config.mcpAccounts ?? [])
                profiles.push({ location: "deployment", value: provider.identity });
        }
        const configuredProfiles = new Map(state.profiles.map((profile) => [profile.id, profile]));
        const overrides = JSON.parse(
            environment["MCP_AUTH_PROFILES"] ?? "[]",
        ) as McpRegistryState["profiles"];
        for (const profile of overrides) configuredProfiles.set(profile.id, profile);
        const targets = management
            .accountTargets()
            .filter((target) => target.server.authentication !== "none")
            .map((target) => {
                const entry = state.connections.find(
                    (value) => value.config.serverId === target.server.serverId,
                )!;
                const reference = configuredProfiles.get(entry.authProfileId)?.discoveryTokenEnv;
                const token = reference ? environment[reference] : undefined;
                return {
                    managementConfigured: Boolean(
                        token && token.length >= 32 && token.length <= 8192 && !/\s/.test(token),
                    ),
                };
            });
        const report = inspectAuthConfigurationPreflight({
            platformAdminCount: adminCount,
            activeRuns: Number(runs.active),
            interruptedRuns: Number(runs.interrupted),
            profiles,
            targets,
            credentialKeyConfigured: /^[a-fA-F0-9]{64}$/.test(
                environment["MODEL_ENCRYPTION_KEY"] ?? "",
            ),
        });
        const blockers = new Set(report.blockers);
        if (missingTables.length) blockers.add("PLATFORM_SCHEMA_INCOMPLETE");
        await client.query("COMMIT");
        return {
            ...report,
            missingTables,
            blockers: [...blockers].sort(),
            preflightPassed: blockers.size === 0,
        };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
    } finally {
        client.release();
    }
}

/** 环境提供连接和密钥；标准输出只有安全计数，错误不回显输入或连接串。 */
async function main() {
    if (!process.env["DATABASE_URL"]) throw new Error("Database configuration required");
    const pool = new Pool({
        connectionString: process.env["DATABASE_URL"],
        connectionTimeoutMillis: 10000,
    });
    try {
        const report = await collectAuthConfigurationPreflight(pool, process.env);
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        if (!report.preflightPassed) process.exitCode = 2;
    } finally {
        await pool.end();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    void main().catch(() => {
        process.stderr.write(
            "AUTH102_PREFLIGHT_FAILED: read-only configuration inspection could not complete.\n",
        );
        process.exitCode = 1;
    });
}
