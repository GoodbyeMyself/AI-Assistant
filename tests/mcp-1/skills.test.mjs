/** 验证技能的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readFile, access } from "node:fs/promises";
import path from "node:path";
import {
    MCP_SKILL_CATALOG_URI,
    parseMcpSkillApprovals,
    readApprovedMcpSkills,
    reviewMcpSkills,
} from "../../packages/mcp-client-runtime/dist/index.js";
import { createRunSkillSnapshot } from "../../apps/agent-server/dist/composition/mcp-skill-snapshot.js";
import { DynamicMcpRuntime } from "../../apps/agent-server/dist/composition/dynamic-mcp-runtime.js";

/** 提供哈希。 */
const hash = (text) => createHash("sha256").update(text).digest("hex");

test("review returns validated original document bytes; selection loads only explicitly approved Skills", async () => {
    const f = fixture();
    const original = f.resources.get("assistant-skill://inspect-status/SKILL.md");
    const reviewed = await reviewMcpSkills({
        client: f.client,
        serverId: f.approval.serverId,
        endpoint: f.approval.endpoint,
        tools: f.approvedTools,
    });
    assert.equal(reviewed.catalogDigest, f.approval.catalogDigest);
    assert.equal(reviewed.skills[0].files[0].text, original);
    assert.match(reviewed.skills[0].files[0].text, /\{\{tool:read_status\}\}/);
    assert.deepEqual(reviewed.skills[0].tools, ["read_status"]);
    const catalog = JSON.parse(f.resources.get(MCP_SKILL_CATALOG_URI));
    catalog.skills.push({ ...catalog.skills[0], name: "not-approved", tools: ["missing_tool"] });
    const catalogText = JSON.stringify(catalog);
    f.resources.set(MCP_SKILL_CATALOG_URI, catalogText);
    f.approval = {
        ...f.approval,
        catalogDigest: hash(catalogText),
        skillNames: ["inspect-status"],
    };
    f.reads.length = 0;
    const selected = await readApprovedMcpSkills(f);
    assert.deepEqual(
        selected.map((skill) => skill.name),
        ["inspect-status"],
    );
    assert.ok(f.reads.every((uri) => !uri.includes("not-approved")));
    const approval = { ...f.approval, skillNames: ["inspect-status", "not-approved"] };
    await assert.rejects(readApprovedMcpSkills({ ...f, approval }), /dependency/);
    const available = await readApprovedMcpSkills({
        ...f,
        approval,
        skipUnavailableDependencies: true,
    });
    assert.deepEqual(
        available.map((skill) => skill.name),
        ["inspect-status"],
    );
    await assert.rejects(
        readApprovedMcpSkills({ ...f, approval: { ...f.approval, skillNames: ["unknown"] } }),
        /missing/,
    );
    assert.throws(() =>
        parseMcpSkillApprovals(JSON.stringify([{ ...f.approval, skillNames: [] }])),
    );
    assert.throws(() =>
        parseMcpSkillApprovals(
            JSON.stringify([{ ...f.approval, skillNames: ["inspect-status", "inspect-status"] }]),
        ),
    );
});

test("database Skill selection and revocation invalidate old dynamic Run snapshots", async () => {
    let skillApproval = { catalogDigest: "a".repeat(64), skillNames: ["inspect-status"] };
    const runtime = new DynamicMcpRuntime(
        () => ({
            secret: "",
            servers: [{ serverId: "example-mcp", enabled: true, approvals: [], skillApproval }],
        }),
        undefined,
        async (_config, _credentials, hooks) => ({
            tools: [],
            serverStatuses: [],
            toolStatuses: [],
            close: async () => {},
            loadSkills: async () => {
                hooks.assertCurrent();
                return [];
            },
        }),
    );
    try {
        const first = await runtime.snapshot();
        skillApproval = { ...skillApproval, skillNames: ["another-guide"] };
        const second = await runtime.snapshot();
        assert.notEqual(first.version, second.version);
        await assert.rejects(first.loadSkills({ id: "user", tenantId: "tenant" }), /changed/);
        skillApproval = null;
        const third = await runtime.snapshot();
        assert.notEqual(second.version, third.version);
        await assert.rejects(second.loadSkills({ id: "user", tenantId: "tenant" }), /changed/);
    } finally {
        await runtime.close();
    }
});

/** 提供fixture。 */
function fixture({
    name = "inspect-status",
    filePath = "SKILL.md",
    dependency = "read_status",
    body = "Use {{tool:read_status}}.",
} = {}) {
    const content = `---\nname: ${name}\ndescription: Inspect current status\nmetadata:\n  tools:\n    - ${dependency}\n---\n${body}\n`;
    const text = JSON.stringify({
        protocol: "assistant-mcp-skills-v1",
        skills: [
            {
                name,
                description: "Inspect current status",
                tools: [dependency],
                files: [{ path: filePath, digest: hash(content) }],
            },
        ],
    });
    const approval = {
        serverId: "example-mcp",
        endpoint: "https://example.com/mcp",
        catalogDigest: hash(text),
    };
    const resources = new Map([
        [MCP_SKILL_CATALOG_URI, text],
        [`assistant-skill://${name}/${filePath}`, content],
    ]);
    const reads = [];
    const client = {
        readResource: async ({ uri }) => {
            reads.push(uri);
            if (!resources.has(uri)) throw Error("Unknown resource");
            return { contents: [{ uri, text: resources.get(uri) }] };
        },
    };
    const approvedTools = [{ serverId: "example-mcp", name: "read_status", riskLevel: "read" }];
    return { approval, resources, reads, client, approvedTools };
}

test("pinned Skill files bind to model tool names, create isolated snapshots and dispose", async () => {
    const f = fixture();
    const skills = await readApprovedMcpSkills(f);
    assert.match(skills[0].files[0].text, /mcp_example-mcp_read_status/);
    assert.doesNotMatch(skills[0].files[0].text, /metadata:/);
    const first = await createRunSkillSnapshot({ mcpSkills: skills });
    const second = await createRunSkillSnapshot({ mcpSkills: skills });
    try {
        assert.notEqual(first.workspaceRoot, second.workspaceRoot);
        assert.deepEqual(first.skills, ["/skills/mcp-example-mcp/inspect-status"]);
        const content = await readFile(
            path.join(first.workspaceRoot, first.skills[0].slice(1), "SKILL.md"),
            "utf8",
        );
        assert.equal(content, skills[0].files[0].text);
        await first.close();
        await assert.rejects(access(first.workspaceRoot));
        await access(second.workspaceRoot);
    } finally {
        await first.close();
        await second.close();
    }
});

test("unapproved content, Tool dependencies and paths fail closed", async () => {
    const cases = [
        (f) => {
            f.approval.catalogDigest = "0".repeat(64);
        },
        (f) => {
            f.resources.set("assistant-skill://inspect-status/SKILL.md", "changed");
        },
        (f) => {
            f.approvedTools = [];
        },
        (f) => {
            f.approvedTools[0].serverId = "other-mcp";
        },
        (f) => {
            f.approvedTools[0].riskLevel = "write";
        },
    ];
    for (const change of cases) {
        const f = fixture();
        change(f);
        await assert.rejects(readApprovedMcpSkills(f));
    }
    for (const filePath of [
        "../SKILL.md",
        "/SKILL.md",
        "references/../../secret.md",
        "C:/secret.md",
        "execute.js",
    ]) {
        const f = fixture({ filePath });
        await assert.rejects(readApprovedMcpSkills(f));
        assert.equal(f.reads.length, 1, "invalid paths must not trigger file requests");
    }
    await assert.rejects(readApprovedMcpSkills(fixture({ body: "Use {{tool:unapproved}}." })));
});

test("connection revocation during resource loading prevents publication", async () => {
    const f = fixture();
    let checks = 0;
    await assert.rejects(
        readApprovedMcpSkills({
            ...f,
            assertCurrent: () => {
                if (++checks === 4) throw Error("revoked");
            },
        }),
        /revoked/,
    );
});

test("Skill approval parsing rejects duplicate servers and unpinned targets", () => {
    const { approval } = fixture();
    assert.deepEqual(parseMcpSkillApprovals(JSON.stringify([approval])), [approval]);
    assert.throws(() => parseMcpSkillApprovals(JSON.stringify([approval, approval])));
    assert.throws(() =>
        parseMcpSkillApprovals(JSON.stringify([{ ...approval, catalogDigest: "unknown" }])),
    );
    assert.throws(() => parseMcpSkillApprovals(JSON.stringify([{ ...approval, extra: true }])));
});

test("snapshot blocks cross-server name conflicts and path escapes", async () => {
    const skills = await readApprovedMcpSkills(fixture());
    await assert.rejects(
        createRunSkillSnapshot({ mcpSkills: [...skills, { ...skills[0], serverId: "other-mcp" }] }),
        /conflict/,
    );
    await assert.rejects(
        createRunSkillSnapshot({
            mcpSkills: [{ ...skills[0], files: [{ path: "../escape.md", text: "x" }] }],
        }),
        /path/,
    );
});

test("dynamic snapshots pass the current principal and invalidate on deployment Skill approval changes", async () => {
    const previous = process.env.MCP_SKILL_APPROVALS;
    const seen = [];
    let enabled = true;

    /** 提供配置。 */
    const config = () => ({
        secret: "",
        servers: [{ serverId: "example-mcp", enabled, approvals: [] }],
    });
    const runtime = new DynamicMcpRuntime(
        config,
        undefined,
        async (_config, _credentials, hooks) => ({
            tools: [],
            serverStatuses: [],
            toolStatuses: [],
            close: async () => {},
            loadSkills: async (principal) => {
                hooks.assertCurrent();
                seen.push(principal);
                return [];
            },
        }),
    );
    try {
        delete process.env.MCP_SKILL_APPROVALS;
        const snapshot = await runtime.snapshot();
        const principal = { id: "user-a", tenantId: "tenant-a" };
        await snapshot.loadSkills(principal);
        assert.equal(seen[0], principal);
        process.env.MCP_SKILL_APPROVALS = JSON.stringify([fixture().approval]);
        const next = await runtime.snapshot();
        assert.notEqual(next.version, snapshot.version);
        await assert.rejects(snapshot.loadSkills(principal), /changed/);
        enabled = false;
        await runtime.snapshot();
        await assert.rejects(next.loadSkills(principal), /changed/);
    } finally {
        await runtime.close();
        if (previous === undefined) delete process.env.MCP_SKILL_APPROVALS;
        else process.env.MCP_SKILL_APPROVALS = previous;
    }
});

test("official Deep Agents discovers a verified MCP Skill through the read-only snapshot", async () => {
    const { createAgentRuntime } = await import("../../packages/agent-runtime/dist/index.js");
    const { FakeStreamingChatModel } = await import("@langchain/core/utils/testing");
    const { AIMessage, HumanMessage } = await import("@langchain/core/messages");
    const snapshot = await createRunSkillSnapshot({
        mcpSkills: await readApprovedMcpSkills(fixture()),
    });
    try {
        const agent = createAgentRuntime({
            model: new FakeStreamingChatModel({ responses: [new AIMessage("ok")] }),
            workspaceRoot: snapshot.workspaceRoot,
            skills: snapshot.skills,
            permissions: [
                { operations: ["read"], paths: ["/skills", "/skills/**"], mode: "allow" },
                { operations: ["read", "write"], paths: ["/**"], mode: "deny" },
            ],
        });
        const result = await agent.invoke(
            { messages: [new HumanMessage("inspect current status")], skillsMetadata: null },
            {
                context: { executionContextId: "mcp-skill-test", contextSnapshotId: "snapshot" },
            },
        );
        assert.ok(
            result.skillsMetadata.some(
                (skill) =>
                    skill.name === "inspect-status" &&
                    skill.path === "/skills/mcp-example-mcp/inspect-status/SKILL.md",
            ),
        );
    } finally {
        await snapshot.close();
    }
});

test("HTTP static Skills use management credentials without resolving personal business credentials", async () => {
    const { createServer } = await import("node:http");
    const { connectApprovedHttpMcps, readHttpMcpDeploymentConfig } =
        await import("../../apps/agent-server/dist/composition/http-mcp-bootstrap.js");
    const { discoverMcpTools } = await import("../../packages/mcp-client-runtime/dist/index.js");
    const f = fixture();
    const definition = {
        name: "read_status",
        description: "Read current status",
        inputSchema: { type: "object", properties: {} },
        outputSchema: { type: "object", properties: { ok: { type: "boolean" } } },
        annotations: { readOnlyHint: true, destructiveHint: false },
        _meta: {
            "com.deep-agents.platform/governance": { protocolVersion: "1", riskLevel: "read" },
        },
    };
    const requests = [];
    const server = createServer(async (request, response) => {
        if (request.method !== "POST") {
            response.writeHead(405).end();
            return;
        }
        let raw = "";
        for await (const chunk of request) raw += chunk;
        const message = JSON.parse(raw);
        if (message.id === undefined) {
            response.writeHead(202).end();
            return;
        }
        requests.push({ method: message.method, credential: request.headers.authorization });
        const result =
            message.method === "initialize"
                ? {
                      protocolVersion: message.params.protocolVersion,
                      capabilities: { tools: {}, resources: {} },
                      serverInfo: { name: "skill-test", version: "1" },
                  }
                : message.method === "tools/list"
                  ? { tools: [definition] }
                  : {
                        contents: [
                            { uri: message.params.uri, text: f.resources.get(message.params.uri) },
                        ],
                    };
        response
            .writeHead(200, { "content-type": "application/json" })
            .end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    });
    const previous = {
        approvals: process.env.MCP_SKILL_APPROVALS,
        discovery: process.env.SKILL_TEST_DISCOVERY,
    };
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    let runtime;
    try {
        const endpoint = `http://127.0.0.1:${server.address().port}/mcp`;
        process.env.MCP_SKILL_APPROVALS = JSON.stringify([{ ...f.approval, endpoint }]);
        process.env.SKILL_TEST_DISCOVERY = "fixture-discovery";
        const [candidate] = await discoverMcpTools(
            { listTools: async () => ({ tools: [definition] }) },
            { serverId: "example-mcp" },
        );
        const config = readHttpMcpDeploymentConfig({
            ASSISTANT_LOCAL_DEMO: "true",
            MCP_HTTP_SERVERS: JSON.stringify([
                {
                    serverId: "example-mcp",
                    endpoint,
                    allowedHosts: [`127.0.0.1:${server.address().port}`],
                    localDemoHttp: true,
                    authentication: "current-user",
                    discoveryTokenEnv: "SKILL_TEST_DISCOVERY",
                    approvals: [
                        {
                            toolName: "read_status",
                            schemaDigest: candidate.schemaDigest,
                            riskLevel: "read",
                        },
                    ],
                },
            ]),
        });
        runtime = await connectApprovedHttpMcps(config, async () => {
            throw new Error("Static metadata must not resolve a business credential");
        });
        await runtime.loadSkills({ id: "alice", tenantId: "tenant-a" });
        await runtime.loadSkills({ id: "bob", tenantId: "tenant-b" });
        const reads = requests.filter((request) => request.method === "resources/read");
        assert.equal(reads.length, 4);
        assert.deepEqual(
            reads.map((read) => read.credential),
            [
                "Bearer fixture-discovery",
                "Bearer fixture-discovery",
                "Bearer fixture-discovery",
                "Bearer fixture-discovery",
            ],
        );
        await runtime.close();
        requests.length = 0;
        const bearerServers = config.servers.map((entry) => {
            const server = {
                ...entry,
                authentication: "bearer",
                bearerTokenEnv: "STORED_MCP_CREDENTIAL",
            };
            delete server.discoveryTokenEnv;
            return server;
        });
        runtime = await connectApprovedHttpMcps(
            {
                ...config,
                servers: bearerServers,
                readCredential: async () => "fixture-shared-ticket",
            },
            async () => {
                throw new Error("Shared-ticket Skills must not request a personal credential");
            },
        );
        await runtime.loadSkills({ id: "alice", tenantId: "tenant-a" });
        await runtime.loadSkills({ id: "bob", tenantId: "tenant-b" });
        const sharedReads = requests.filter((request) => request.method === "resources/read");
        assert.equal(sharedReads.length, 4);
        assert.ok(sharedReads.every((read) => read.credential === "Bearer fixture-shared-ticket"));
        process.env.MCP_SKILL_APPROVALS = JSON.stringify([
            { ...f.approval, endpoint: "https://other.example/mcp" },
        ]);
        await assert.rejects(
            connectApprovedHttpMcps(config, async () => "fixture-user"),
            /endpoint/,
        );
    } finally {
        await runtime?.close();
        await new Promise((resolve) => server.close(resolve));
        if (previous.approvals === undefined) delete process.env.MCP_SKILL_APPROVALS;
        else process.env.MCP_SKILL_APPROVALS = previous.approvals;
        if (previous.discovery === undefined) delete process.env.SKILL_TEST_DISCOVERY;
        else process.env.SKILL_TEST_DISCOVERY = previous.discovery;
    }
});

test("instruction-only Skills load without approved business Tools or business calls", async () => {
    const f = fixture({
        body: "Describe only capabilities present in the current approved inventory.",
    });
    const uri = "assistant-skill://inspect-status/SKILL.md";
    const content = f.resources.get(uri).replace("  tools:\n    - read_status", "  tools: []");
    const catalog = JSON.parse(f.resources.get(MCP_SKILL_CATALOG_URI));
    catalog.skills[0].tools = [];
    catalog.skills[0].files[0].digest = hash(content);
    const text = JSON.stringify(catalog);
    f.resources.set(uri, content);
    f.resources.set(MCP_SKILL_CATALOG_URI, text);
    f.approval.catalogDigest = hash(text);
    f.approvedTools = [];
    const skills = await readApprovedMcpSkills(f);
    assert.equal(skills.length, 1);
    assert.deepEqual(f.reads, [MCP_SKILL_CATALOG_URI, uri]);
    assert.doesNotMatch(skills[0].files[0].text, /metadata:/);
});
