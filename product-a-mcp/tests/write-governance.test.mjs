/** 验证 write-governance 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadConfiguredTools, parseToolYaml } from "../dist/configured-tools/load.js";
import { executeConfiguredTool } from "../dist/configured-tools/execute.js";
import { canonical, digest } from "../dist/security/write-governance.js";
import { registerConfiguredTools } from "../dist/configured-tools/register.js";
const tools = loadConfiguredTools(fileURLToPath(new URL("../tools/", import.meta.url)));
const secret = "test-only-approval-secret-".repeat(4);

test("known business conflict returns a fixed public error; replay and unknown errors stay private", async (t) => {
    setup(t);
    const tool = tools.find((x) => x.name === "delete_data_source");
    let handler;
    registerConfiguredTools(
        {
            /** 注册工具。 */
            registerTool(_name, _config, callback) {
                handler = callback;
            },
        },
        [tool],
    );
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => {
        calls++;
        return Response.json(
            {
                success: false,
                message: "Data source is referenced by metadata collection tasks: 2",
                data: null,
            },
            { status: 409 },
        );
    });
    const input = { id: 2 };

    /** 提供invoke。 */
    const invoke = (key) => {
        const identity = auth(tool, input, key);
        return handler(input, {
            mcpReq: {
                signal: identity.signal,
                _meta: { "com.deep-agents.platform/write-approval": identity.writeApproval },
            },
            http: { authInfo: identity.authInfo },
        });
    };
    const result = await invoke("c".repeat(64));
    assert.equal(result.isError, true);
    assert.deepEqual(result._meta["com.deep-agents.platform/public-error"], {
        code: "DATA_SOURCE_IN_USE",
        message: "数据源被元数据任务引用，请先解除关联后再删除。",
    });
    assert.equal(JSON.stringify(result).includes("metadata collection tasks: 2"), false);
    const replay = await invoke("c".repeat(64));
    assert.equal(replay._meta, undefined);
    assert.equal(calls, 1);
    t.mock.method(globalThis, "fetch", async () =>
        Response.json(
            { success: false, message: "private-password-and-internal-url" },
            { status: 409 },
        ),
    );
    const unknown = await invoke("d".repeat(64));
    assert.equal(unknown._meta, undefined);
    assert.equal(JSON.stringify(unknown).includes("private-password"), false);
});

/** 提供认证。 */
function auth(tool, input, key = "a".repeat(64)) {
    const payload = {
        key,
        tool: tool.name,
        inputDigest: digest(input),
        tokenDigest: digest("test-token"),
        expires: Date.now() + 60000,
    };
    return {
        signal: new AbortController().signal,
        authInfo: {
            token: "test-token",
            clientId: "test",
            scopes: [],
            extra: {
                subjectId: "test-subject",
                tenantId: "test-tenant",
                businessAuthenticated: true,
            },
        },
        writeApproval: {
            ...payload,
            signature: createHmac("sha256", secret).update(canonical(payload)).digest("hex"),
        },
    };
}

/** 提供setup。 */
function setup(t) {
    const dir = mkdtempSync(join(tmpdir(), "product-a-write-"));
    const values = {
        PRODUCT_A_GATEWAY_BASE_URL: "https://approved.example",
        PRODUCT_A_MCP_DELEGATION_SECRET: secret,
        PRODUCT_A_WRITE_RECEIPTS_DIR: dir,
    };
    const old = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
    Object.assign(process.env, values);
    t.after(() => {
        for (const key of Object.keys(values))
            old[key] === undefined ? delete process.env[key] : (process.env[key] = old[key]);
        rmSync(dir, { recursive: true, force: true });
    });
}
test("write risk must agree with HTTP method; credentials and identity are absent from schemas", () => {
    for (const tool of tools.filter((x) => x.risk !== "read")) {
        for (const field of [
            "password",
            "passwordOrSecret",
            "token",
            "authorization",
            "userId",
            "tenantId",
            "configJson",
        ])
            assert.equal(Object.hasOwn(tool.inputSchema.properties, field), false);
    }
    assert.throws(() =>
        parseToolYaml(
            "version: 1\ntools:\n  - name: bad\n    description: bad\n    risk: read\n    inputSchema: {}\n    request: { method: DELETE, path: /api/test }\n    response: { outputSchema: {} }",
        ),
    );
});
test("missing approval, tampered arguments/token/signature, discovery and unverified identities never reach upstream", async (t) => {
    setup(t);
    const tool = tools.find((x) => x.name === "delete_device");
    const input = { id: 1 };
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => {
        calls++;
        throw Error("must not call");
    });
    const good = auth(tool, input);
    await assert.rejects(executeConfiguredTool(tool, input, { ...good, writeApproval: undefined }));
    await assert.rejects(executeConfiguredTool(tool, { id: 2 }, good));
    await assert.rejects(
        executeConfiguredTool(tool, input, {
            ...good,
            authInfo: { ...good.authInfo, token: "other" },
        }),
    );
    await assert.rejects(
        executeConfiguredTool(tool, input, {
            ...good,
            writeApproval: { ...good.writeApproval, signature: "0".repeat(64) },
        }),
    );
    for (const extra of [{ purpose: "discovery" }, { businessAuthenticated: false }])
        await assert.rejects(
            executeConfiguredTool(tool, input, {
                ...good,
                authInfo: { ...good.authInfo, extra: { ...good.authInfo.extra, ...extra } },
            }),
        );
    assert.equal(calls, 0);
});
test("update merges private configuration on server and persistent receipts deduplicate the exact call", async (t) => {
    setup(t);
    const tool = tools.find((x) => x.name === "update_data_source");
    const input = { id: 1, description: "updated" };
    let writes = 0;
    let reads = 0;
    t.mock.method(globalThis, "fetch", async (_url, init) => {
        if (init.method === "GET") {
            reads++;
            return Response.json({
                success: true,
                data: {
                    id: 1,
                    name: "Source",
                    type: "DATABASE",
                    connectionUrl: "private-url",
                    username: "private-user",
                    configJson: "not-a-source-field",
                },
            });
        }
        writes++;
        const body = JSON.parse(init.body);
        assert.equal(init.method, "PUT");
        assert.equal(body.connectionUrl, "private-url");
        assert.equal(body.username, "private-user");
        assert.equal(body.description, "updated");
        assert.equal(body.configJson, undefined);
        return Response.json({
            success: true,
            data: { id: 1, name: "Source", type: "DATABASE", connectionUrl: "private-url" },
        });
    });
    const first = await executeConfiguredTool(tool, input, auth(tool, input));
    assert.deepEqual(first, { id: 1, name: "Source", type: "DATABASE" });
    assert.deepEqual(await executeConfiguredTool(tool, input, auth(tool, input)), first);
    assert.equal(writes, 1);
    assert.equal(reads, 1);
    await assert.rejects(
        executeConfiguredTool(
            tool,
            { id: 1, description: "different" },
            auth(tool, { id: 1, description: "different" }),
        ),
    );
    assert.equal(writes, 1);
});
test("uncertain write is never automatically resent and successful DELETE returns the business success marker", async (t) => {
    setup(t);
    const tool = tools.find((x) => x.name === "delete_device");
    const input = { id: 1 };
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => {
        calls++;
        throw Error("response lost after request");
    });
    await assert.rejects(executeConfiguredTool(tool, input, auth(tool, input)));
    await assert.rejects(executeConfiguredTool(tool, input, auth(tool, input)));
    assert.equal(calls, 1);
    t.mock.method(globalThis, "fetch", async (_url, init) => {
        assert.equal(init.method, "DELETE");
        assert.equal(init.body, undefined);
        return Response.json({ success: true, data: null });
    });
    assert.deepEqual(await executeConfiguredTool(tool, input, auth(tool, input, "b".repeat(64))), {
        success: true,
    });
});
