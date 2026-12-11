/** 验证 transport 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import {
    AssistantApiError,
    AssistantApiTransport,
} from "../../packages/assistant-transport/dist/index.js";

test("chat and management share credentials and retry a 401 only once", async () => {
    let credential = "expired";
    let refreshes = 0;
    const calls = [];
    const transport = new AssistantApiTransport({
        apiBaseUrl: "https://fixture.invalid/api/v1/",
        getAccessCredential: () => credential,
        onUnauthenticated: () => {
            refreshes += 1;
            credential = "renewed";
        },
        fetchImpl: async (url, init) => {
            calls.push({ url, init });
            return init.headers.authorization === "Bearer expired"
                ? Response.json({ code: "EXPIRED" }, { status: 401 })
                : Response.json({ items: [] });
        },
    });
    await transport.listSessions();
    await transport.getMcpConfiguration();
    assert.equal(refreshes, 1);
    assert.deepEqual(
        calls.map((call) => call.url),
        [
            "https://fixture.invalid/api/v1/sessions",
            "https://fixture.invalid/api/v1/sessions",
            "https://fixture.invalid/api/v1/mcp/connections",
        ],
    );
    assert.equal(calls[2].init.headers.authorization, "Bearer renewed");
});

test("attachment upload preserves raw body and never retries authentication", async () => {
    const file = new File(["fixture"], "document.txt");
    const controller = new AbortController();
    let calls = 0;
    let refreshes = 0;
    const transport = new AssistantApiTransport({
        getAccessCredential: () => "fixture",
        onUnauthenticated: () => {
            refreshes += 1;
        },
        fetchImpl: async (url, init) => {
            calls += 1;
            assert.equal(url, "/api/v1/sessions/a%2Fb/attachments");
            assert.equal(init.body, file);
            assert.equal(init.signal, controller.signal);
            assert.equal(init.headers["content-type"], "application/octet-stream");
            assert.equal(init.headers["x-file-name"], "document.txt");
            return Response.json({ code: "EXPIRED", message: "expired" }, { status: 401 });
        },
    });
    await assert.rejects(
        transport.uploadAttachment("a/b", file, controller.signal),
        (error) => error instanceof AssistantApiError && error.status === 401,
    );
    assert.equal(calls, 1);
    assert.equal(refreshes, 0);
});

test("run trace totals fall back only when an older server rejects the total query", async () => {
    const calls = [];
    let status = 400;
    const transport = new AssistantApiTransport({
        getAccessCredential: () => undefined,
        fetchImpl: async (url) => {
            calls.push(url);
            if (!url.includes("includeTotal=")) return Response.json({ items: [] });
            if (status === 200) return Response.json({ items: [], total: 0 });
            return Response.json(
                { code: status === 400 ? "INVALID_INPUT" : "FORBIDDEN" },
                { status },
            );
        },
    });
    const query = {
        cursor: "opaque",
        sessionId: "session",
        groupBy: "session",
        includeTotal: true,
    };
    const legacy = "/api/v1/run-traces?cursor=opaque&sessionId=session&groupBy=session";
    const withTotal = legacy + "&includeTotal=true";
    assert.deepEqual(await transport.listRunTraces(query), { items: [] });
    assert.deepEqual(calls.splice(0), [withTotal, legacy]);

    status = 200;
    assert.deepEqual(await transport.listRunTraces(query), { items: [], total: 0 });
    assert.deepEqual(calls.splice(0), [withTotal]);

    status = 403;
    await assert.rejects(transport.listRunTraces(query), { status: 403 });
    assert.deepEqual(calls, [withTotal]);
});

test("write and governance calls preserve encoded paths, methods and payloads", async () => {
    const calls = [];
    const transport = new AssistantApiTransport({
        getAccessCredential: () => "fixture",
        fetchImpl: async (url, init) => {
            calls.push({ url, method: init.method, body: JSON.parse(init.body) });
            return Response.json({});
        },
    });
    await transport.approveMcpTools("server/a", 7, "discovery", ["read"]);
    await transport.executeTraceCleanup("plan/a", "digest");
    await transport.createContextSnapshot({ page: "fixture" }, "assistant");
    assert.deepEqual(calls, [
        {
            url: "/api/v1/mcp/connections/server%2Fa/approval",
            method: "POST",
            body: { revision: 7, discoveryId: "discovery", toolNames: ["read"] },
        },
        {
            url: "/api/v1/run-traces/retention/plan%2Fa/execute",
            method: "POST",
            body: { confirmationDigest: "digest" },
        },
        { url: "/api/v1/context/snapshots", method: "POST", body: { page: "fixture" } },
    ]);
});

test("Skill review, approval and revoke share credentials and bind the selected server and revision", async () => {
    const calls = [];
    const transport = new AssistantApiTransport({
        getAccessCredential: () => "fixture",
        fetchImpl: async (url, init) => {
            assert.equal(init.headers.authorization, "Bearer fixture");
            calls.push({ url, method: init.method, body: JSON.parse(init.body) });
            return Response.json({});
        },
    });
    await transport.testMcpSkills("server/a", 4);
    await transport.approveMcpSkills("server/a", 4, "review-id", ["read-guide"]);
    await transport.revokeMcpSkills("server/a", 5);
    assert.deepEqual(calls, [
        {
            url: "/api/v1/mcp/connections/server%2Fa/skills-test",
            method: "POST",
            body: { revision: 4 },
        },
        {
            url: "/api/v1/mcp/connections/server%2Fa/skills-approval",
            method: "POST",
            body: { revision: 4, discoveryId: "review-id", skillNames: ["read-guide"] },
        },
        {
            url: "/api/v1/mcp/connections/server%2Fa/skills-approval",
            method: "DELETE",
            body: { revision: 5 },
        },
    ]);
});

test("AG-UI reconnect uses the public getRun override and stops at a terminal run", async () => {
    let statusChecks = 0;
    class FixtureTransport extends AssistantApiTransport {
        /** 获取运行。 */
        async getRun(runId) {
            statusChecks += 1;
            assert.equal(runId, "run/a");
            return { sessionId: "session", status: "completed" };
        }
    }
    const transport = new FixtureTransport({
        getAccessCredential: () => "fixture",
        fetchImpl: async () => {
            throw new Error("fixture connection failure");
        },
    });
    const events = [];
    for await (const event of transport.watchRunAgUi("run/a")) events.push(event);
    assert.deepEqual(events, []);
    assert.equal(statusChecks, 1);
});
