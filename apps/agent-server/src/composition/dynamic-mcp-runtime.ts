/** 按 registry revision 懒连接各 HTTP MCP Server，失败隔离且支持按主体分片。 */

import { parseMcpSkillApprovals } from "@assistant/mcp-client-runtime";
import { createHash } from "node:crypto";
import { connectApprovedHttpMcps, type HttpMcpConfiguration } from "./http-mcp-bootstrap.js";
import type { ConfiguredMcpRuntime } from "./mcp-bootstrap.js";
import type { VerifiedPrincipal } from "@assistant/context";
import { ServiceError } from "../shared/errors.js";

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
interface PrincipalShard {
    runtime: DynamicMcpRuntime;
    users: number;
    ready: Promise<void>;
}

interface Entry {
    serverId: string;
    enabled: boolean;
    state: "disconnected" | "ready" | "unavailable" | "disabled";
    runtime?: ConfiguredMcpRuntime | undefined;
    /** 最近一次连接失败的业务错误码，供状态摘要区分配置缺失与网络故障。 */
    errorCode?: string;
    checkedAt: number;
    retryAt: number;
    pending?: Promise<void>;
}

/** 构造阶段不做网络 I/O；每个 server 独立重连与失败边界。 */
export class DynamicMcpRuntime implements ConfiguredMcpRuntime {
    readonly #principals = new Map<string, PrincipalShard>();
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

    /** 为当前操作保留主体分片。容量不足时只淘汰最早闲置的分片。 */
    private acquirePrincipal(principal: VerifiedPrincipal) {
        if (this.#closed) throw new Error("MCP runtime is closed.");
        const key = digest([principal.tenantId, principal.id, principal.authorizationRef]);
        let shard = this.#principals.get(key);
        if (!shard) {
            let ready = Promise.resolve();
            if (this.#principals.size >= 1000) {
                const idle = [...this.#principals].find(([, entry]) => entry.users === 0);
                if (!idle)
                    throw new ServiceError("MCP_UNAVAILABLE", "MCP 连接繁忙，请稍后重试。", 503);

                this.#principals.delete(idle[0]);
                ready = this.retire(idle[1].runtime) ?? ready;
            }

            const credentials: CredentialFor = async (context) => {
                if (context.principalId !== principal.id || context.tenantId !== principal.tenantId)
                    throw new Error("MCP discovery owner mismatch.");
                if (!this.credentials) throw new Error("Current-user credential provider missing.");
                return this.credentials(context);
            };
            shard = {
                runtime: new DynamicMcpRuntime(this.loadConfig, credentials, this.connect, this.now),
                users: 0,
                ready,
            };
            this.#principals.set(key, shard);
        }

        const leased = shard;
        leased.users++;
        let released = false;
        return {
            runtime: leased.runtime,
            ready: leased.ready,
            release: () => {
                if (released) return;
                released = true;
                leased.users--;
                // 按最后释放顺序维护空闲淘汰次序。关闭后不再写回 Map。
                if (leased.users === 0 && !this.#closed) {
                    this.#principals.delete(key);
                    this.#principals.set(key, leased);
                }
            },
        };
    }

    /**
     * 状态读取优先取对应主体分片，未初始化时回退共享连接状态。
     * 元数据本身走管理通道，分片只用于隔离执行闭包，不再代表发现身份。
     */
    serverStatusesFor(principal: VerifiedPrincipal) {
        return (
            this.#principals.get(
                digest([principal.tenantId, principal.id, principal.authorizationRef]),
            )?.runtime.serverStatuses ?? this.serverStatuses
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
        return closing;
    }

    /** 加载 registry 并比对 revision；配置变更时退役全部 entry 并重置连接状态。 */
    private sync(): Config | undefined {
        if (this.#closed) throw new Error("MCP runtime is closed.");
        let config: Config | undefined;
        try {
            config = this.loadConfig();
        } catch {
            this.#invalid = true;
            for (const entry of this.#entries.values()) void this.retire(entry.runtime);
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
            for (const entry of this.#entries.values()) void this.retire(entry.runtime);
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
            ...(entry.state === "unavailable"
                ? { errorCode: entry.errorCode ?? "MCP_UNAVAILABLE" }
                : {}),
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
        release?: () => void;
    }> {
        if (this.#closed) throw new Error("MCP runtime is closed.");
        if (principal) {
            const lease = this.acquirePrincipal(principal);
            try {
                await lease.ready;
                return { ...(await lease.runtime.snapshot(serverIds)), release: lease.release };
            } catch (error) {
                lease.release();
                throw error;
            }
        }
        let config: Config | undefined;
        try {
            config = this.sync();
        } catch {
            return { tools: [], version: digest({ configuration: "invalid" }) };
        }
        const revision = this.#revision;
        // 已批准静态资料的连接即使没有工具授权也要建立，否则说明类 Skill 会随票证缺失而消失。
        const environmentSkillServers = new Set(
            parseMcpSkillApprovals(process.env["MCP_SKILL_APPROVALS"]).map(
                (entry) => entry.serverId,
            ),
        );
        await Promise.allSettled(
            (config?.servers ?? [])
                .filter(
                    (server) =>
                        server.enabled &&
                        (!serverIds ||
                            serverIds.includes(server.serverId) ||
                            Boolean(server.skillApproval) ||
                            environmentSkillServers.has(server.serverId)),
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
                            void this.retire(entry.runtime);
                            entry.runtime = undefined;
                            entry.state = "unavailable";
                            entry.errorCode = "MCP_UNAVAILABLE";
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
                            void this.retire(entry.runtime);
                            entry.runtime = runtime;
                            connected = undefined;
                            entry.state = "ready";
                            // 连接恢复后清除上一次失败原因，避免状态摘要残留旧错误。
                            delete entry.errorCode;
                            entry.checkedAt = this.now();
                            entry.retryAt = 0;
                        } catch (error) {
                            void this.retire(entry.runtime);
                            entry.runtime = undefined;
                            entry.state = "unavailable";
                            // 保留受控错误码，使管理页能区分"缺少管理凭据"与网络/协议故障。
                            entry.errorCode =
                                error instanceof ServiceError ? error.code : "MCP_UNAVAILABLE";
                            entry.retryAt = this.now() + 5000;
                        } finally {
                            void this.retire(connected);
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

                // 静态资料与本人业务授权解耦：按已启用连接加载，避免缺少票证时整库 Skill 消失。
                // 资料可读不代表工具可用，工具仍按 Run 的授权快照筛选并在调用时再次鉴权。
                const skillRuntimes = [...this.#entries.values()]
                    .filter((entry) => entry.enabled && entry.runtime)
                    .map((entry) => entry.runtime!);
                const results = await Promise.allSettled(
                    skillRuntimes.map(
                        async (runtime) => (await runtime.loadSkills?.(principal, runId)) ?? [],
                    ),
                );
                const skills = results.flatMap((result) =>
                    result.status === "fulfilled" ? result.value : [],
                );
                this.sync();
                if (revision !== this.#revision)
                    throw new Error("MCP Skill configuration changed.");
                const available = new Set(tools.map((tool) => tool.name));
                return skills.filter((skill) =>
                    (skill.requiredToolNames ?? []).every((name) => available.has(name)),
                );
            },
        };
    }

    /** 在当前用户运行时中解析草稿工具审批并执行预检。 */
    preflightCsvDraft: NonNullable<ConfiguredMcpRuntime["preflightCsvDraft"]> = async (
        attachments,
        principal,
        input,
        signal,
    ) => {
        const lease = this.acquirePrincipal(principal);
        try {
            await lease.ready;
            await lease.runtime.snapshot([input.serverId]);
            const entry = lease.runtime.#entries.get(input.serverId);
            if (!entry?.enabled || !entry.runtime?.preflightCsvDraft)
                throw new Error("草稿工具所在服务不可用。");
            return await entry.runtime.preflightCsvDraft(attachments, principal, input, signal);
        } finally {
            lease.release();
        }
    };

    resolveEvidence: NonNullable<ConfiguredMcpRuntime["resolveEvidence"]> = async (
        query,
        principal,
        context,
    ) => {
        const lease = this.acquirePrincipal(principal);
        try {
            await lease.ready;
            await lease.runtime.snapshot([query.serverId]);
            const entry = lease.runtime.#entries.get(query.serverId);
            if (!entry?.enabled || !entry.runtime?.resolveEvidence)
                throw new Error("MCP evidence source is unavailable.");
            return await entry.runtime.resolveEvidence(query, principal, context);
        } finally {
            lease.release();
        }
    };

    /** 关闭当前状态。 */
    async close() {
        this.#closed = true;
        await Promise.allSettled([...this.#principals.values()].map(({ runtime }) => runtime.close()));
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
