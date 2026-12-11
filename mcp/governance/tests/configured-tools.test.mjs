/** 验证 configured-tools 的行为与边界。 */

import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import {
    listToolYamlFiles,
    loadConfiguredTools,
    parseToolYaml,
} from "../dist/configured-tools/load.js";
import { executeConfiguredTool } from "../dist/configured-tools/execute.js";
import { registerConfiguredTools } from "../dist/configured-tools/register.js";
import { compileSchema, projectResult } from "../dist/configured-tools/schema.js";
import {
    protectGovernanceResult,
    protectConfiguredResult,
    protectionDigest,
    validateProtectionRules,
} from "../dist/security/data-protection.js";
import {
    persistProtectionAudit,
    queryProtectionAudit,
    queryLegacyProtectionAudit,
} from "../dist/audit/protection-audit.js";

const yaml = readFileSync(new URL("./fixtures/metadata.yaml", import.meta.url), "utf8");
test("data source form is explicitly declared in discovered schema while business validation stays required", async () => {
    const tools = loadConfiguredTools(fileURLToPath(new URL("../tools/", import.meta.url)));
    const create = tools.find((tool) => tool.name === "create_data_source");
    const validator = compileSchema(create.inputSchema);
    assert.throws(() => validator.parse({}));
    assert.throws(() => validator.parse({ name: "Example", type: "OTHER" }));
    assert.throws(() =>
        validator.parse({ name: "Example", type: "DATABASE", password: "never-accepted" }),
    );
    assert.deepEqual(validator.parse({ name: "Example", type: "DATABASE" }), {
        name: "Example",
        type: "DATABASE",
    });
    const server = new McpServer({ name: "form-schema-test", version: "1" });
    registerConfiguredTools(server, [create]);
    const client = new Client({ name: "form-client", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    try {
        await Promise.all([server.connect(b), client.connect(a)]);
        const definition = (await client.listTools()).tools[0];
        assert.deepEqual(definition.inputSchema["x-a2ui-form"], {
            version: 1,
            title: "新建数据源",
        });
        assert.deepEqual(definition.inputSchema.required, ["name", "type"]);
        assert.equal(definition.inputSchema.properties.name.title, "名称");
        assert.equal(definition.annotations.readOnlyHint, false);
        assert.equal(
            definition.outputSchema["x-assistant-data-policy"].digest,
            protectionDigest(create.response.protection),
        );
    } finally {
        await client.close();
        await server.close();
    }
});
test("device preflight uses the create input schema and a separate read-only endpoint", () => {
    const tools = loadConfiguredTools(fileURLToPath(new URL("../tools/", import.meta.url)));
    const create = tools.find((tool) => tool.name === "create_device");
    const preflight = tools.find((tool) => tool.name === "validate_create_device");
    const { "x-csv-draft": draft, ...createInput } = create.inputSchema;
    assert.deepEqual(preflight.inputSchema, createInput);
    assert.equal(draft.preflightTool, preflight.name);
    assert.deepEqual(Object.keys(draft.columns).sort(), Object.keys(createInput.properties).sort());
    assert.deepEqual(preflight.request.body, create.request.body);
    assert.equal(preflight.risk, "read");
    assert.equal(preflight.request.method, "POST");
    assert.equal(preflight.request.path, "/iot-device/devices/validate-create");
});

test("four service directories expose 23 one-tool files", () => {
    const paths = listToolYamlFiles(fileURLToPath(new URL("../tools/", import.meta.url)));
    assert.equal(paths.length, 23);
    assert.ok(paths.every((path) => path.split("/").length === 2));
    for (const path of paths) {
        const definitions = parseToolYaml(
            readFileSync(new URL(`../tools/${path}`, import.meta.url), "utf8"),
        );
        assert.equal(definitions.length, 1);
        assert.equal(path.split("/").at(-1), `${definitions[0].name}.yaml`);
    }
    const tools = loadConfiguredTools(fileURLToPath(new URL("../tools/", import.meta.url)));
    assert.equal(tools.length, 23);
    assert.equal(tools.filter((tool) => tool.risk === "read").length, 11);
    assert.equal(tools.filter((tool) => tool.risk === "write").length, 8);
    assert.equal(tools.filter((tool) => tool.risk === "destructive").length, 4);
});

test("loader supports legacy root files and one service level while rejecting duplicates and deeper directories", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "tool-layout-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, "service"));
    writeFileSync(join(dir, "old.yaml"), yaml);
    writeFileSync(
        join(dir, "service", "new.yaml"),
        yaml.replace("get_configured_table_detail", "get_second_detail"),
    );
    assert.equal(loadConfiguredTools(dir).length, 2);
    writeFileSync(join(dir, "service", "new.yaml"), yaml);
    assert.throws(() => loadConfiguredTools(dir));
    mkdirSync(join(dir, "service", "nested"));
    assert.throws(() => listToolYamlFiles(dir));
});
const auth = {
    signal: new AbortController().signal,
    authInfo: {
        token: "test-only-token",
        clientId: "test",
        scopes: [],
        extra: { subjectId: "test-subject", tenantId: "test-tenant" },
    },
};

test("Governance protects nested output and removes credentials and identity fields", () => {
    const phone = ["138", "0000", "0000"].join("");
    const email = ["alice", "example.com"].join("@");
    const identity = ["110105", "19491231", "002X"].join("");
    assert.deepEqual(
        protectGovernanceResult({
            items: [{ phone, email, idCard: identity, password: "synthetic-secret" }],
            tokenCount: 7,
        }),
        {
            items: [{ phone: "138****0000", email: "a***@example.com" }],
            tokenCount: 7,
        },
    );
    assert.throws(() => protectGovernanceResult({ phone: 13800000000 }));
    assert.throws(() => protectGovernanceResult({ email: "not-an-email" }));
});

test("field policies validate schema paths, protect nested arrays and emit value-free audit", (t) => {
    const schema = {
        type: "object",
        additionalProperties: false,
        required: ["items"],
        properties: {
            items: {
                type: "array",
                items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["name"],
                    properties: {
                        name: { type: "string" },
                        note: { type: "string" },
                    },
                },
            },
        },
    };
    const rules = [
        { path: "items.*.name", action: "mask" },
        { path: "items.*.note", action: "remove" },
    ];
    validateProtectionRules(schema, rules);
    assert.throws(() =>
        validateProtectionRules(schema, [{ path: "items.*.name", action: "remove" }]),
    );
    assert.throws(() =>
        validateProtectionRules(schema, [{ path: "items.*.missing", action: "mask" }]),
    );
    assert.throws(() => validateProtectionRules(schema, [...rules, rules[0]]));
    assert.notEqual(protectionDigest(rules), protectionDigest([]));
    const events = [];
    t.mock.method(console, "error", (event) => events.push(JSON.parse(event)));
    const raw = { items: [{ name: "synthetic-private-name", note: "synthetic-private-note" }] };
    let captured;
    assert.deepEqual(
        protectConfiguredResult(raw, rules, "test_tool", (event) => {
            captured = event;
        }),
        { items: [{ name: "***" }] },
    );
    assert.deepEqual(captured.policySnapshot.rules.slice(0, 2), [
        { target: "items.*.name", action: "遮盖", description: "字段值替换为 ***" },
        { target: "items.*.note", action: "移除", description: "从响应中移除此字段" },
    ]);
    assert.ok(!JSON.stringify(captured).includes("synthetic-private"));
    assert.equal(events[0].policySnapshot, undefined, "ordinary logs remain summary-only");
    const original = JSON.stringify(captured.policySnapshot);
    rules[0].path = "changed";
    assert.equal(
        JSON.stringify(captured.policySnapshot),
        original,
        "snapshot is detached from current configuration",
    );
    let blocked;
    assert.throws(() =>
        protectConfiguredResult(
            { name: 123 },
            [{ path: "name", action: "mask" }],
            "test_tool",
            (event) => {
                blocked = event;
            },
        ),
    );
    assert.equal(blocked.status, "blocked");
    assert.equal(blocked.policySnapshot.rules[0].target, "name");
    assert.equal(raw.items[0].name, "synthetic-private-name");
    assert.equal(events[0].event, "data_protection");
    assert.equal(events[0].masked, 1);
    assert.equal(events[0].removed, 1);
    assert.ok(!JSON.stringify(events).includes("synthetic-private"));
});

test("configured field policy changes the approved digest and applies to gateway results", async (t) => {
    const configured = yaml.replace(
        "      outputSchema:",
        "      protection:\n        - path: name\n          action: mask\n      outputSchema:",
    );
    const [tool] = parseToolYaml(configured);
    assert.notEqual(protectionDigest(tool.response.protection), protectionDigest([]));
    assert.throws(() => parseToolYaml(configured.replace("action: mask", "action: remove")));
    const oldBase = process.env.GOVERNANCE_GATEWAY_BASE_URL;
    process.env.GOVERNANCE_GATEWAY_BASE_URL = "https://approved.example";
    t.after(() => {
        if (oldBase === undefined) delete process.env.GOVERNANCE_GATEWAY_BASE_URL;
        else process.env.GOVERNANCE_GATEWAY_BASE_URL = oldBase;
    });
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({ data: { tableId: "orders", name: "synthetic-name" } }),
    );
    assert.deepEqual(await executeConfiguredTool(tool, { tableId: "orders" }, auth), {
        tableId: "orders",
        name: "***",
    });
});

test("protection audit persists safe records, paginates, and fails closed when unavailable", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "protection-audit-"));
    const keys = ["NODE_ENV", "GOVERNANCE_PROTECTION_AUDIT_DIR", "GOVERNANCE_MCP_DELEGATION_SECRET"];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    t.after(() => {
        for (const key of keys) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
        rmSync(dir, { recursive: true, force: true });
    });
    process.env.NODE_ENV = "production";
    process.env.GOVERNANCE_PROTECTION_AUDIT_DIR = dir;
    process.env.GOVERNANCE_MCP_DELEGATION_SECRET = "synthetic-test-secret-".repeat(4);
    const event = {
        event: "data_protection",
        tool: "list_records",
        policyDigest: protectionDigest([]),
        status: "processed",
        removed: 1,
        masked: 2,
    };
    const policySnapshot = {
        version: "test-policy",
        rules: [{ target: "name", action: "遮盖", description: "字段值替换为 ***" }],
    };
    persistProtectionAudit({ ...event, policySnapshot }, auth);
    persistProtectionAudit({ ...event, tool: "other_tool", policySnapshot }, auth);
    const page = queryProtectionAudit(dir, { limit: 1 });
    assert.equal(page.items.length, 1);
    assert.equal(queryProtectionAudit(dir, { limit: 1, before: page.nextCursor }).items.length, 1);
    assert.equal(queryProtectionAudit(dir, { limit: 10, tool: "list_records" }).items.length, 1);
    assert.deepEqual(
        queryProtectionAudit(dir, { limit: 10, tool: "list_records" }).items[0].policySnapshot,
        policySnapshot,
    );
    assert.throws(
        () => persistProtectionAudit(event, auth),
        "records without a rule snapshot must be rejected",
    );
    assert.equal(queryProtectionAudit(dir, { limit: 10, status: "blocked" }).items.length, 0);
    assert.equal(queryProtectionAudit(dir, { limit: 10, status: "processed" }).items.length, 2);
    assert.throws(() => queryProtectionAudit(dir, { limit: 10, from: "bad-date" }));
    assert.ok(!JSON.stringify(page).includes("test-subject"));
    assert.ok(!JSON.stringify(page).includes("test-only-token"));
    assert.throws(() => queryProtectionAudit(dir, { limit: 1, before: "../private" }));
    delete process.env.GOVERNANCE_PROTECTION_AUDIT_DIR;
    assert.throws(() => persistProtectionAudit(event, auth));
});

test("legacy audit records remain separately queryable without migration", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "protection-legacy-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const id = "11111111-1111-4111-8111-111111111111";
    const record = {
        event: "data_protection",
        tool: "list_records",
        policyDigest: "a".repeat(64),
        status: "processed",
        removed: 0,
        masked: 1,
        id,
        timestamp: "2026-10-27T01:55:43.374Z",
        tenantRef: "b".repeat(64),
        actorRef: "c".repeat(64),
    };
    record.policySnapshot = { version: "test-policy", rules: [] };
    writeFileSync(join(dir, `20261027T015543374Z-${id}.json`), JSON.stringify(record));
    assert.deepEqual(queryLegacyProtectionAudit(dir, { limit: 10 }).items, [record]);
});

test("Mock gateway result is protected before the MCP response", async (t) => {
    const oldBase = process.env.GOVERNANCE_GATEWAY_BASE_URL;
    process.env.GOVERNANCE_GATEWAY_BASE_URL = "https://approved.example";
    t.after(() => {
        if (oldBase === undefined) delete process.env.GOVERNANCE_GATEWAY_BASE_URL;
        else process.env.GOVERNANCE_GATEWAY_BASE_URL = oldBase;
    });
    const phone = ["138", "0000", "0000"].join("");
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({ data: { tableId: "orders", name: `Contact ${phone}` } }),
    );
    const [tool] = parseToolYaml(yaml);
    const result = await executeConfiguredTool(tool, { tableId: "orders" }, auth);
    assert.equal(result.name, "Contact 138****0000");
    assert.ok(!JSON.stringify(result).includes(phone));
});

test("approved output projection strips connection details and nested task configuration", () => {
    const schema = {
        type: "object",
        additionalProperties: false,
        required: ["items"],
        properties: {
            items: {
                type: "array",
                items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["id", "name"],
                    properties: { id: { type: "integer" }, name: { type: "string" } },
                },
            },
        },
    };
    const result = projectResult(
        {
            items: [
                {
                    id: 1,
                    name: "Visible",
                    connectionUrl: "hidden",
                    username: "hidden",
                    configJson: "hidden",
                },
            ],
            token: "hidden",
        },
        schema,
    );
    assert.deepEqual(result, { items: [{ id: 1, name: "Visible" }] });
});

test("YAML validates batches, rejects unsupported schema, identity and invalid mappings", () => {
    assert.equal(parseToolYaml(yaml).length, 1);
    const second = yaml
        .slice(yaml.indexOf("  - name:"))
        .replace("get_configured_table_detail", "get_second_detail");
    assert.equal(parseToolYaml(`${yaml}\n${second}`).length, 2);
    assert.throws(() =>
        parseToolYaml(yaml.replace("type: string", "type: string\n          format: date")),
    );
    assert.throws(() => parseToolYaml(yaml.replaceAll("tableId", "tenantId")));
    assert.throws(() => parseToolYaml(yaml.replace("tableId: tableId", "tableId: missing")));
    assert.throws(() => parseToolYaml("version: 1\nversion: 1\ntools: []"));
});

test("Mock gateway: maps parameters, injects identity, validates output and blocks unsafe calls", async (t) => {
    const oldBase = process.env.GOVERNANCE_GATEWAY_BASE_URL;
    process.env.GOVERNANCE_GATEWAY_BASE_URL = "https://approved.example";
    t.after(() => {
        if (oldBase === undefined) delete process.env.GOVERNANCE_GATEWAY_BASE_URL;
        else process.env.GOVERNANCE_GATEWAY_BASE_URL = oldBase;
    });
    let calls = 0;
    t.mock.method(globalThis, "fetch", async (url, init) => {
        calls++;
        assert.equal(String(url), "https://approved.example/metadata/tables/orders");
        assert.equal(init.headers.get("authorization"), "Bearer test-only-token");
        assert.equal(init.headers.get("x-tenant-id"), "test-tenant");
        assert.equal(init.redirect, "error");
        assert.ok(init.signal instanceof AbortSignal);
        return Response.json({ data: { tableId: "orders", name: "Orders" } });
    });
    const [tool] = parseToolYaml(yaml);
    assert.deepEqual(await executeConfiguredTool(tool, { tableId: "orders" }, auth), {
        tableId: "orders",
        name: "Orders",
    });
    await assert.rejects(executeConfiguredTool(tool, { tableId: "../private" }, auth));
    await assert.rejects(
        executeConfiguredTool(tool, { tableId: "orders", tenantId: "other" }, auth),
    );
    await assert.rejects(
        executeConfiguredTool(tool, { tableId: "orders" }, { signal: auth.signal }),
    );
    assert.equal(calls, 1);
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({ data: { tableId: "orders", name: "Orders", secret: "hidden" } }),
    );
    await assert.rejects(executeConfiguredTool(tool, { tableId: "orders" }, auth));
    t.mock.method(globalThis, "fetch", async () => Response.json({ data: "x".repeat(1048576) }));
    await assert.rejects(executeConfiguredTool(tool, { tableId: "orders" }, auth));
});

test("MCP discovers configured schemas and rejects duplicate Tool names", async () => {
    const server = new McpServer({ name: "configured-test", version: "1" });
    const tools = parseToolYaml(yaml);
    registerConfiguredTools(server, tools);
    assert.throws(() => registerConfiguredTools(server, tools));
    const client = new Client({ name: "test", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    try {
        await Promise.all([server.connect(b), client.connect(a)]);
        const result = await client.listTools();
        assert.equal(result.tools[0].name, tools[0].name);
        assert.equal(result.tools[0].inputSchema.additionalProperties, false);
        assert.equal(result.tools[0].outputSchema.type, "object");
        const denied = await client.callTool({
            name: tools[0].name,
            arguments: { tableId: "orders" },
        });
        assert.equal(denied.isError, true);
        assert.ok(!JSON.stringify(denied).includes("test-only-token"));
    } finally {
        await client.close();
        await server.close();
    }
});

test("production HTTP gateway requires verified business mode and an approved local origin", async (t) => {
    const auditDir = mkdtempSync(join(tmpdir(), "protection-prod-"));
    const keys = [
        "NODE_ENV",
        "GOVERNANCE_AUTH_MODE",
        "GOVERNANCE_GATEWAY_ALLOWED_ORIGIN",
        "GOVERNANCE_GATEWAY_ALLOW_LOCAL_HTTP",
        "GOVERNANCE_GATEWAY_BASE_URL",
        "GOVERNANCE_PROTECTION_AUDIT_DIR",
        "GOVERNANCE_MCP_DELEGATION_SECRET",
    ];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    t.after(() => {
        for (const key of keys) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
        rmSync(auditDir, { recursive: true, force: true });
    });
    process.env.NODE_ENV = "production";
    process.env.GOVERNANCE_PROTECTION_AUDIT_DIR = auditDir;
    process.env.GOVERNANCE_MCP_DELEGATION_SECRET = "synthetic-test-secret-".repeat(4);
    process.env.GOVERNANCE_AUTH_MODE = "business";
    process.env.GOVERNANCE_GATEWAY_ALLOWED_ORIGIN = "http://governance-gateway:8080";
    process.env.GOVERNANCE_GATEWAY_BASE_URL = "http://governance-gateway:8080";
    delete process.env.GOVERNANCE_GATEWAY_ALLOW_LOCAL_HTTP;
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => {
        calls++;
        return Response.json({ data: { tableId: "orders", name: "Orders" } });
    });
    const verifiedAuth = {
        ...auth,
        authInfo: {
            ...auth.authInfo,
            extra: { ...auth.authInfo.extra, businessAuthenticated: true },
        },
    };
    const [tool] = parseToolYaml(yaml);
    await assert.rejects(executeConfiguredTool(tool, { tableId: "orders" }, verifiedAuth));
    process.env.GOVERNANCE_GATEWAY_ALLOW_LOCAL_HTTP = "true";
    delete process.env.GOVERNANCE_PROTECTION_AUDIT_DIR;
    await assert.rejects(executeConfiguredTool(tool, { tableId: "orders" }, verifiedAuth));
    assert.equal(calls, 0);
    process.env.GOVERNANCE_PROTECTION_AUDIT_DIR = auditDir;
    await executeConfiguredTool(tool, { tableId: "orders" }, verifiedAuth);
    assert.equal(calls, 1);
    assert.equal(queryProtectionAudit(auditDir, { limit: 10 }).items.length, 1);
    for (const target of ["http://external.example:8080", "http://governance-gateway:80"]) {
        process.env.GOVERNANCE_GATEWAY_BASE_URL = target;
        await assert.rejects(executeConfiguredTool(tool, { tableId: "orders" }, verifiedAuth));
    }
    process.env.GOVERNANCE_GATEWAY_BASE_URL = "http://governance-gateway:8080";
    process.env.GOVERNANCE_GATEWAY_ALLOWED_ORIGIN = "http://other-host:8080";
    await assert.rejects(executeConfiguredTool(tool, { tableId: "orders" }, verifiedAuth));
    assert.equal(calls, 1);
});
