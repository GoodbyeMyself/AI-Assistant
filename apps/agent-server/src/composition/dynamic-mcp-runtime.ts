/** dynamicMCP运行时模块，负责 src/composition 下的实现。 */

import { parseMcpSkillApprovals } from "@assistant/mcp-client-runtime";
import { createHash } from "node:crypto";
import { connectApprovedHttpMcps, type HttpMcpConfiguration } from "./http-mcp-bootstrap.js";
import type { ConfiguredMcpRuntime } from "./mcp-bootstrap.js";

type Config = HttpMcpConfiguration;
type CredentialFor = Parameters<typeof connectApprovedHttpMcps>[1];
type Hooks = NonNullable<Parameters<typeof connectApprovedHttpMcps>[2]>;
type Connector = (
    config: Config,
    credentials: CredentialFor,
    hooks: Hooks,
) => Promise<ConfiguredMcpRuntime>;

/** 计算摘要：当前状态。 */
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

/** No network I/O during construction. Each configured server is an independent failure boundary. */
export class DynamicMcpRuntime implements ConfiguredMcpRuntime {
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

    /** 提供retire。 */
    private retire(runtime: ConfiguredMcpRuntime | undefined) {
        if (!runtime) return;
        const closing = Promise.resolve()
            .then(() => runtime.close())
            .catch(() => undefined);
        this.#retiring.add(closing);
        void closing.then(() => this.#retiring.delete(closing));
    }

    /** 提供sync。 */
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

    /** 提供工具。 */
    get tools() {
        return [...this.#entries.values()].flatMap((entry) => entry.runtime?.tools ?? []);
    }

    /** 提供服务端Statuses。 */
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

    /** 提供工具Statuses。 */
    get toolStatuses(): ConfiguredMcpRuntime["toolStatuses"] {
        try {
            this.sync();
        } catch {
            return [];
        }
        return [...this.#entries.values()].flatMap((entry) => entry.runtime?.toolStatuses ?? []);
    }

    /** 提供快照。 */
    async snapshot(serverIds?: readonly string[]) {
        if (this.#closed) throw new Error("MCP runtime is closed.");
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
        await this.snapshot();
        const entry = this.#entries.get(query.serverId);
        if (!entry?.enabled || !entry.runtime?.resolveEvidence)
            throw new Error("MCP evidence source is unavailable.");
        return entry.runtime.resolveEvidence(query, principal);
    };

    /** 关闭当前状态。 */
    async close() {
        this.#closed = true;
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
