/** 停服维护时重命名同一 MCP 的地址与标识；默认回滚预览，不输出凭证。 */
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

/** 保持运行时账号绑定的指纹序列化规则。 */
function hash(value) {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** 对齐认证配置的覆盖语义，缺省字段不得继承旧连接残留值。 */
function effectiveTarget(entry, profile) {
    return {
        ...entry.config,
        authentication: profile.authentication,
        localDemoHttp: profile.localDemoHttp,
        discoveryTokenEnv: profile.discoveryTokenEnv,
        requireWriteProof: profile.requireWriteProof,
    };
}

/** 只迁移已匹配的授权指纹；失效、漂移和过期状态保持原样。 */
export function renameMcpBinding(binding, to, oldFingerprint, newFingerprint, cipher, scope) {
    const plaintext = cipher.decrypt(scope(binding), binding.credential);
    const next = {
        ...binding,
        server_id: to,
        fingerprint: binding.fingerprint === oldFingerprint ? newFingerprint : binding.fingerprint,
    };
    next.credential = cipher.encrypt(scope(next), plaintext);
    return next;
}

/** 使用部署依赖执行原子迁移；应用时必须已停止全部后端实例。 */
async function main() {
    const { values } = parseArgs({
        options: {
            from: { type: "string" },
            to: { type: "string" },
            hostname: { type: "string" },
            runtime: { type: "string", default: "apps/agent-server" },
            apply: { type: "boolean", default: false },
            "server-stopped": { type: "boolean", default: false },
            "same-server": { type: "boolean", default: false },
        },
    });
    const { from, to, hostname } = values;
    if (
        !from ||
        !to ||
        from === to ||
        ![from, to].every((id) => /^[a-z0-9][a-z0-9._-]{1,63}$/.test(id)) ||
        !hostname ||
        !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(hostname)
    )
        throw new Error("Required: --from <id> --to <id> --hostname <same-server-host>");
    if (values.apply && (!values["server-stopped"] || !values["same-server"]))
        throw new Error("Apply requires --server-stopped --same-server after deployment checks.");
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
    const runtime = resolve(values.runtime);
    const require = createRequire(resolve(runtime, "package.json"));
    const { Pool } = require("pg");
    const { McpCredentialCipher } = await import(
        pathToFileURL(resolve(runtime, "dist/modules/mcp/accounts/crypto.js"))
    );
    const { bindingScope, providerSchema } = await import(
        pathToFileURL(resolve(runtime, "dist/modules/mcp/accounts/service.js"))
    );
    const { mcpTargetFingerprint } = await import(
        pathToFileURL(resolve(runtime, "dist/modules/mcp/connection-service.js"))
    );
    const cipher = new McpCredentialCipher(process.env.MODEL_ENCRYPTION_KEY ?? "");
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const db = await pool.connect();
    try {
        await db.query("BEGIN");
        await db.query("SET LOCAL lock_timeout = '5s'");
        const lease = await db.query("SELECT pg_try_advisory_xact_lock(74102832) AS locked");
        if (!lease.rows[0]?.locked) throw new Error("Stop the platform backend before migration.");
        const result = await db.query(
            "SELECT revision,record FROM assistant.mcp_configuration WHERE id='deployment' FOR UPDATE",
        );
        const row = result.rows[0];
        if (!row) throw new Error("MCP configuration is missing.");
        const state = structuredClone(row.record);
        const entry = state.connections.find((item) => item.config.serverId === from);
        if (!entry || state.connections.some((item) => item.config.serverId === to))
            throw new Error("Source missing or destination already exists; no changes made.");
        if (state.tokens?.[to] !== undefined) throw new Error("Destination credential exists.");
        const profile = state.profiles.find((item) => item.id === entry.authProfileId);
        if (
            !profile ||
            state.connections.some(
                (item) => item !== entry && item.authProfileId === entry.authProfileId,
            )
        )
            throw new Error("Migration requires a dedicated persisted authentication profile.");
        if (
            JSON.parse(process.env.MCP_AUTH_PROFILES ?? "[]").some((item) => item.id === profile.id)
        )
            throw new Error(
                "Environment overrides this profile; migrate deployment profile first.",
            );
        const endpoint = new URL(entry.config.endpoint);
        if (
            endpoint.origin !== profile.origin ||
            endpoint.username ||
            endpoint.password ||
            endpoint.search ||
            endpoint.hash
        )
            throw new Error("Source address/profile mismatch.");
        const oldEndpoint = endpoint.href;
        const oldTarget = mcpTargetFingerprint(entry, effectiveTarget(entry, profile));
        const oldScope = JSON.stringify([
            "shared-mcp",
            from,
            entry.config.endpoint,
            entry.authProfileId,
        ]);
        const token =
            state.tokens?.[from] === undefined
                ? undefined
                : cipher.decrypt(oldScope, state.tokens[from]);
        endpoint.hostname = hostname;
        entry.config.serverId = to;
        entry.config.name = to;
        entry.config.endpoint = endpoint.href;
        entry.config.allowedHosts = [endpoint.host];
        profile.origin = endpoint.origin;
        profile.label = `${to} · 既有认证`;
        const newTarget = mcpTargetFingerprint(entry, effectiveTarget(entry, profile));
        if (token !== undefined) {
            delete state.tokens[from];
            state.tokens[to] = cipher.encrypt(
                JSON.stringify(["shared-mcp", to, endpoint.href, entry.authProfileId]),
                token,
            );
        }
        const providers = await db.query(
            "SELECT * FROM assistant.mcp_account_providers WHERE server_id=ANY($1) FOR UPDATE",
            [[from, to]],
        );
        if (providers.rows.some((item) => item.server_id === to))
            throw new Error("Destination provider exists.");
        const provider = providers.rows.find((item) => item.server_id === from);
        const providerMatches = provider?.target_fingerprint === oldTarget;
        const parsed = provider ? providerSchema.parse(provider.record) : undefined;
        const oldBindingFingerprint = hash([
            oldTarget,
            parsed && providerMatches ? { ...parsed, serverId: from } : undefined,
        ]);
        const newBindingFingerprint = hash([
            newTarget,
            parsed && providerMatches ? { ...parsed, serverId: to } : undefined,
        ]);
        const bindings = await db.query(
            "SELECT * FROM assistant.mcp_user_bindings WHERE server_id=ANY($1) FOR UPDATE",
            [[from, to]],
        );
        if (bindings.rows.some((item) => item.server_id === to))
            throw new Error("Destination bindings exist.");
        for (const binding of bindings.rows) {
            const next = renameMcpBinding(
                binding,
                to,
                oldBindingFingerprint,
                newBindingFingerprint,
                cipher,
                bindingScope,
            );
            await db.query(
                "UPDATE assistant.mcp_user_bindings SET server_id=$1,fingerprint=$2,credential=$3 WHERE id=$4",
                [to, next.fingerprint, next.credential, binding.id],
            );
        }
        if (provider)
            await db.query(
                "UPDATE assistant.mcp_account_providers SET server_id=$1,target_fingerprint=$2 WHERE server_id=$3",
                [to, providerMatches ? newTarget : provider.target_fingerprint, from],
            );
        // 旧 Run 不得悄悄切换工具标识；保留历史审计与会话，新请求使用新配置。
        const pins = await db.query("DELETE FROM assistant.mcp_binding_runs WHERE server_id=$1", [
            from,
        ]);
        state.revision = row.revision + 1;
        await db.query(
            "UPDATE assistant.mcp_configuration SET revision=$1,record=$2,updated_at=now() WHERE id='deployment'",
            [state.revision, JSON.stringify(state)],
        );
        if (values.apply)
            await db.query(
                "INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome) VALUES($1,'deployment-maintenance','platform','mcp.connection.rename',$2,'success')",
                [randomUUID(), `${from}->${to}`],
            );
        await db.query(values.apply ? "COMMIT" : "ROLLBACK");
        console.log(
            JSON.stringify({
                applied: values.apply,
                from,
                to,
                oldEndpoint,
                endpoint: endpoint.href,
                bindings: bindings.rowCount,
                invalidatedRunPins: pins.rowCount,
            }),
        );
    } catch (error) {
        await db.query("ROLLBACK");
        throw error;
    } finally {
        db.release();
        await pool.end();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
    main().catch(() => {
        // 不将数据库连接串、票证或加密错误细节带入部署日志。
        console.error(
            "MCP rename failed; transaction rolled back. Check source, destination, runtime and approved configuration.",
        );
        process.exitCode = 1;
    });
