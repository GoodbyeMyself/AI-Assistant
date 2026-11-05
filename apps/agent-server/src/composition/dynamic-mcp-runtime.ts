/** 按 registry revision 懒连接各 HTTP MCP Server，失败隔离且支持按主体分片。 */

import { parseMcpSkillApprovals } from "@assistant/mcp-client-runtime";
import { createHash } from "node:crypto";
import { connectApprovedHttpMcps, type HttpMcpConfiguration } from "./http-mcp-bootstrap.js";
import type { ConfiguredMcpRuntime } from "./mcp-bootstrap.js";
import type { VerifiedPrincipal } from "@assistant/context";

type Config = HttpMcpConfiguration;
type CredentialFor = Parameters<typeof connectApprovedHttpMcps>[1];
type Hooks = NonNullable<Parameters<typeof connectApprovedHttpMcps>[2]>;
type Connector = (
    config: Config,
    credentials: CredentialFor,
    hooks: Hooks,
) => Promise<ConfiguredMcpRuntime>;

/** 对配置或主体键做稳定 SHA-256 摘要，用于 runtime revision 与分片键。 */
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
interface Entry {
    serverId: string;
    enabled: boolean;
    state: "disconnected" | "ready" | "unavailable" | "disabled";
    runtime?: ConfiguredMcpRuntime | undefined;
    checkedAt: number;
    retryAt: number;
    pending?: Promise<void>;
}

/** 构造阶段不做网络 I/O；每个 server 独立重连与失败边界。 */
export class DynamicMcpRuntime implements ConfiguredMcpRuntime {
    readonly #principals = new Map<string, DynamicMcpRuntime>();
    readonly #entries = new Map<string, Entry>();
    #revision = "";
    #invalid = false;
    #closed = false;
    readonly #retiring = new Set<Promise<void>>();

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly loadConfig: () => Config | undefined,
        private readonly credentials?: CredentialFor,
        private readonly connect: Connector = connectApprovedHttpMcps,
        private readonly now: () => number = Date.now,
    ) {}

    /** 仅接受服务端可信主体，当前用户凭证不落入全局发现缓存。 */
    currentCredential(principal: VerifiedPrincipal, serverId: string) {
        if (this.#closed) return Promise.reject(new Error("MCP runtime is closed."));
        if (!this.credentials)
            return Promise.reject(new Error("Current-user credential provider missing."));
        return this.credentials({
            principalId: principal.id,
            tenantId: principal.tenantId,
            authorizationRef: principal.authorizationRef,
            serverId,
        });
    }

    /** 按主体与认证引用分隔发现结果，调用时仍重新取票证及校验 Run 授权。 */
    private forPrincipal(principal: VerifiedPrincipal): DynamicMcpRuntime {
        if (this.#closed) throw new Error("MCP runtime is closed.");
        const key = digest([principal.tenantId, principal.id, principal.authorizationRef]);
        const existing = this.#principals.get(key);
        if (existing) return existing;
        if (this.#principals.size >= 1000)
            throw new Error("MCP principal runtime capacity reached.");
        const credentials: CredentialFor = async (context) => {
            if (context.principalId !== principal.id || context.tenantId !== principal.tenantId)
                throw new Error("MCP discovery owner mismatch.");
            if (!this.credentials) throw new Error("Current-user credential provider missing.");
            return this.credentials(context);
        };
        const runtime = new DynamicMcpRuntime(
            () => {
                const config = this.loadConfig();
                if (!config) return config;
                return {
                    ...config,
                    readCurrentUserDiscoveryCredential: (serverId: string) =>
                        this.currentCredential(principal, serverId),
                };
            },
            credentials,
            this.connect,
            this.now,
        );
        this.#principals.set(key, runtime);
        return runtime;
    }

    /** 状态仅展示对应主体的发现结果，不复用其他用户的成功/失败。 */
    serverStatusesFor(principal: VerifiedPrincipal) {
        return (
            this.#principals.get(
                digest([principal.tenantId, principal.id, principal.authorizationRef]),
            )?.serverStatuses ?? this.serverStatuses
        );
    }

    /** 异步 close 旧 MCP runtime，失败忽略以免阻塞 sync。 */
    private retire(runtime: ConfiguredMcpRuntime | undefined) {
        if (!runtime) return;
        const closing = Promise.resolve()
            .then(() => runtime.close())
            .catch(() => undefined);
        this.#retiring.add(closing);
        void closing.then(() => this.#retiring.delete(closing));
    }

    /** 加载 registry 并比对 revision；配置变更时退役全部 entry 并重置连接状态。 */
    private sync(): Config | undefined {
        if (this.#closed) throw new Error("MCP runtime is closed.");
        let config: Config | undefined;
        try {
            config = this.loadConfig();
        } catch {
            this.#invalid = true;
            for (const entry of this.#entries.values()) this.retire(entry.runtime);
            this.#entries.clear();
            this.#revision = "invalid";
            throw new Error("MCP configuration is invalid.");
        }
        this.#invalid = false;
        const revision = digest({
            config: config ?? [],
            skills: config?.servers.some((server) => server.skillApproval === undefined)
                ? parseMcpSkillApprovals(process.env["MCP_SKILL_APPROVALS"])
                : [],
        });
        if (revision !== this.#revision) {
            for (const entry of this.#entries.values()) this.retire(entry.runtime);
            this.#entries.clear();
            for (const server of config?.servers ?? []) {
                this.#entries.set(server.serverId, {
                    serverId: server.serverId,
                    enabled: server.enabled,
                    state: server.enabled ? "disconnected" : "disabled",
                    checkedAt: 0,
                    retryAt: 0,
                });
            }
            this.#revision = revision;
        }
        return config;
    }

    /** 当前已连接 server 暴露的全部 LangChain MCP tools。 */
    get tools() {
        return [...this.#entries.values()].flatMap((entry) => entry.runtime?.tools ?? []);
    }

    /** 各 server 连接状态摘要，供 Shell/MCP 管理 UI 展示。 */
    get serverStatuses(): ConfiguredMcpRuntime["serverStatuses"] {
        try {
            this.sync();
        } catch {
            return [
                { serverId: "configuration", status: "invalid", errorCode: "MCP_CONFIG_INVALID" },
            ];
        }
        return [...this.#entries.values()].map((entry) => ({
            serverId: entry.serverId,
            status: entry.state,
            transport: "streamable-http",
            approvedToolCount: entry.runtime?.tools.length ?? 0,
            ...(entry.state === "unavailable" ? { errorCode: "MCP_UNAVAILABLE" } : {}),
        }));
    }

    /** 各 server 已批准 Tool 的 schema/risk 元数据列表。 */
    get toolStatuses(): ConfiguredMcpRuntime["toolStatuses"] {
        try {
            this.sync();
        } catch {
            return [];
        }
        return [...this.#entries.values()].flatMap((entry) => entry.runtime?.toolStatuses ?? []);
    }

    /** 按 serverIds 懒连接并返回 tools 与 revision；principal 存在时分片到子 runtime。 */
    async snapshot(
        serverIds?: readonly string[],
        principal?: VerifiedPrincipal,
    ): Promise<{
        tools: ConfiguredMcpRuntime["tools"];
        version: string;
        loadSkills?: NonNullable<ConfiguredMcpRuntime["loadSkills"]>;
    }> {
        if (this.#closed) throw new Error("MCP runtime is closed.");
        if (principal) return this.forPrincipal(principal).snapshot(serverIds);
        let config: Config | undefined;
        try {
            config = this.sync();
        } catch {
            return { tools: [], version: digest({ configuration: "invalid" }) };
        }
        const revision = this.#revision;
        await Promise.allSettled(
            (config?.servers ?? [])
                .filter(
                    (server) =>
                        server.enabled && (!serverIds || serverIds.includes(server.serverId)),
                )
                .map(async (server) => {
                    const entry = this.#entries.get(server.serverId)!;
                    if (entry.pending) return entry.pending;
                    if (entry.runtime && this.now() - entry.checkedAt < 30000) return;
                    if (!entry.runtime && this.now() < entry.retryAt) return;
                    const hooks: Hooks = {
                        assertCurrent: () => {
                            this.sync();
                            if (
                                this.#revision !== revision ||
                                this.#entries.get(server.serverId) !== entry ||
                                !entry.enabled
                            )
                                throw new Error("MCP configuration changed; begin a new run.");
                        },
                        onUnavailable: () => {
                            this.retire(entry.runtime);
                            entry.runtime = undefined;
                            entry.state = "unavailable";
                            entry.retryAt = this.now() + 5000;
                        },
                    };
                    entry.pending = (async () => {
                        let connected: ConfiguredMcpRuntime | undefined;
                        try {
                            const runtime = await this.connect(
                                { ...config!, servers: [server] },
                                this.credentials,
                                hooks,
                            );
                            connected = runtime;
                            hooks.assertCurrent?.();
                            if (this.#closed) {
                                return;
                            }
                            this.retire(entry.runtime);
                            entry.runtime = runtime;
                            connected = undefined;
                            entry.state = "ready";
                            entry.checkedAt = this.now();
                            entry.retryAt = 0;
                        } catch {
                            this.retire(entry.runtime);
                            entry.runtime = undefined;
                            entry.state = "unavailable";
                            entry.retryAt = this.now() + 5000;
                        } finally {
                            this.retire(connected);
                            delete entry.pending;
                        }
                    })();
                    await entry.pending;
                }),
        );
        try {
            this.sync();
        } catch {
            return { tools: [], version: digest({ configuration: "invalid" }) };
        }
        if (this.#revision !== revision || this.#invalid)
            throw new Error("MCP configuration changed during discovery.");
        const selectedEntries = [...this.#entries.values()].filter(
            (entry) =>
                entry.enabled &&
                entry.runtime &&
                (!serverIds || serverIds.includes(entry.serverId)),
        );
        const tools = selectedEntries.flatMap((entry) => entry.runtime!.tools);
        if (new Set(tools.map((tool) => tool.name)).size !== tools.length)
            throw new Error("MCP tool names conflict.");
        const runtimes = selectedEntries.map((entry) => entry.runtime!);
        return {
            tools,
            version: digest({
                revision,
                tools: runtimes.flatMap((runtime) => runtime.toolStatuses),
            }),
            loadSkills: async (
                principal: Parameters<NonNullable<ConfiguredMcpRuntime["loadSkills"]>>[0],
                runId?: string,
            ) => {
                this.sync();
                if (revision !== this.#revision)
                    throw new Error("MCP Skill configuration changed.");
                const results = await Promise.allSettled(
                    runtimes.map(
                        async (runtime) => (await runtime.loadSkills?.(principal, runId)) ?? [],
                    ),
                );
                const skills = results.flatMap((result) =>
                    result.status === "fulfilled" ? result.value : [],
                );
                this.sync();
                if (revision !== this.#revision)
                    throw new Error("MCP Skill configuration changed.");
                return skills;
            },
        };
    }

    resolveEvidence: NonNullable<ConfiguredMcpRuntime["resolveEvidence"]> = async (
        query,
        principal,
    ) => {
        const scoped = this.forPrincipal(principal);
        await scoped.snapshot([query.serverId]);
        const entry = scoped.#entries.get(query.serverId);
        if (!entry?.enabled || !entry.runtime?.resolveEvidence)
            throw new Error("MCP evidence source is unavailable.");
        return entry.runtime.resolveEvidence(query, principal);
    };

    /** 关闭当前状态。 */
    async close() {
        this.#closed = true;
        await Promise.allSettled([...this.#principals.values()].map((runtime) => runtime.close()));
        this.#principals.clear();
        await Promise.allSettled(
            [...this.#entries.values()].map(async (entry) => {
                await entry.pending;
                await entry.runtime?.close();
            }),
        );
        this.#entries.clear();
        await Promise.allSettled([...this.#retiring]);
    }
}
