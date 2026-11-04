/** 验证宿主交接browser的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import ts from "typescript";

/** 提供moduleWithBrowser。 */
async function moduleWithBrowser(path, browser) {
    const source = await readFile(new URL(path, import.meta.url), "utf8");
    const result = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023 },
    });
    const exports = {};
    runInNewContext(result.outputText, { exports, URL, ...browser });
    return exports;
}

test("browser Mock: real Token preview uses one host handoff and then platform session, never token in request body", async () => {
    const helper = await moduleWithBrowser(
        "../../apps/assistant-web/src/pages/accounts/host-handoff.ts",
        { window: { location: { hash: "" } } },
    );

    /** 提供credential。 */
    const credential = () => "real-format-test-token";
    let issued = 0;
    const calls = [];
    const user = { id: "platform-user:host", isAdmin: false, accountType: "host" };

    /** 请求Impl。 */
    const fetchImpl = async (path, init) => {
        issued++;
        assert.equal(path, "/api/v1/embed/web-tickets");
        assert.equal(init.headers.authorization, "Bearer real-format-test-token");
        assert.equal(init.credentials, "omit");
        assert.equal(JSON.parse(init.body).targetOrigin, "http://127.0.0.1:5314");
        assert.ok(!init.body.includes("real-format-test-token"));
        return { ok: true, json: async () => ({ ticket: "c".repeat(64) }) };
    };

    /** 请求当前状态。 */
    const request = async (path, init) => {
        const action = init ? JSON.parse(init.body).action : "session";
        calls.push(action);
        return action === "inspect"
            ? { conflict: false }
            : action === "session"
              ? user
              : { ok: true };
    };
    const first = helper.beginCredentialHostLogin(
        credential,
        request,
        fetchImpl,
        "http://127.0.0.1:5314",
    );
    assert.equal(
        first,
        helper.beginCredentialHostLogin(credential, request, fetchImpl, "http://127.0.0.1:5314"),
    );
    assert.equal((await first).result.user, user);
    assert.equal(issued, 1);
    assert.deepEqual(calls, ["inspect", "exchange", "session"]);
});

test("browser Mock: rejected Token or origin never falls back to a personal session", async () => {
    const helper = await moduleWithBrowser(
        "../../apps/assistant-web/src/pages/accounts/host-handoff.ts",
        { window: { location: { hash: "" } } },
    );
    let requests = 0;
    await assert.rejects(
        helper.beginCredentialHostLogin(
            () => "invalid-token",
            async () => {
                requests++;
            },
            async () => ({ ok: false }),
            "http://127.0.0.1:5314",
        ),
    );
    assert.equal(requests, 0);
});

test("browser Mock: normal host launch directly exchanges once, including StrictMode duplicate initialization", async () => {
    const helper = await moduleWithBrowser(
        "../../apps/assistant-web/src/pages/accounts/host-handoff.ts",
        { window: { location: { hash: "" } } },
    );
    const calls = [];
    const user = { id: "platform-user:host", isAdmin: false, accountType: "host" };

    /** 请求当前状态。 */
    const request = async (path, init) => {
        const action = init ? JSON.parse(init.body).action : "session";
        calls.push([path, action]);
        return action === "inspect"
            ? { linked: false, conflict: false, canLink: false }
            : action === "session"
              ? user
              : { ok: true };
    };
    const first = helper.beginHostLogin("a".repeat(64), request);
    const second = helper.beginHostLogin("a".repeat(64), request);
    assert.equal(first, second);
    const result = await first;
    assert.equal(result.kind, "ready");
    assert.equal(result.user, user);
    assert.deepEqual(calls, [
        ["host-handoff", "inspect"],
        ["host-handoff", "exchange"],
        ["session", "session"],
    ]);
});

test("browser Mock: account conflict stops automatic exchange; optional linking requires an explicit action", async () => {
    const helper = await moduleWithBrowser(
        "../../apps/assistant-web/src/pages/accounts/host-handoff.ts",
        { window: { location: { hash: "" } } },
    );
    const actions = [];

    /** 请求当前状态。 */
    const request = async (path, init) => {
        const action = init ? JSON.parse(init.body).action : "session";
        actions.push(action);
        return action === "inspect" ? { conflict: true, canLink: true } : { id: "current-local" };
    };
    assert.equal((await helper.beginHostLogin("b".repeat(64), request)).kind, "choice");
    assert.deepEqual(actions, ["inspect"]);
    await helper.completeHostLogin("b".repeat(64), "link", request);
    assert.deepEqual(actions, ["inspect", "link", "session"]);
});

test("browser Mock: capture clears the fragment before interaction without persistent token storage", async () => {
    const ticket = "a".repeat(64);
    let replaced;
    const helper = await moduleWithBrowser(
        "../../apps/assistant-web/src/pages/accounts/host-handoff.ts",
        {
            window: {
                location: {
                    hash: `#assistant-handoff=${ticket}`,
                    pathname: "/assistant",
                    search: "?view=chat",
                },
                history: {
                    state: { test: true },
                    replaceState: (...args) => {
                        replaced = args;
                    },
                },
            },
        },
    );
    assert.equal(helper.initialHostHandoff, ticket);
    assert.equal(replaced[2], "/assistant?view=chat");
    const invalid = await moduleWithBrowser(
        "../../apps/assistant-web/src/pages/accounts/host-handoff.ts",
        {
            window: {
                location: {
                    hash: "#assistant-handoff=not-a-valid-code",
                    pathname: "/assistant",
                    search: "",
                },
                history: {
                    replaceState: (...args) => {
                        replaced = args;
                    },
                },
            },
        },
    );
    assert.equal(invalid.initialHostHandoff, undefined);
    assert.equal(replaced[2], "/assistant");
});

test("browser Mock: host requests a one-time code via the existing proxy prefix, never via URL credentials", async () => {
    let received;
    const helper = await moduleWithBrowser(
        "../../packages/iframe-bridge/src/host/embed-ticket.ts",
        {
            location: { href: "https://host.example/work" },
            fetch: async (url, options) => {
                received = { url: url.href, options };
                return { ok: true, status: 201, json: async () => ({ ticket: "b".repeat(64) }) };
            },
        },
    );
    assert.equal(
        await helper.createWebHandoff(
            {
                ticketEndpoint: "/assistant-api/api/v1/embed/tickets",
                accessToken: "private-host-token",
            },
            "https://assistant.example",
        ),
        "b".repeat(64),
    );
    assert.equal(received.url, "https://host.example/assistant-api/api/v1/embed/web-tickets");
    assert.equal(received.options.headers.authorization, "Bearer private-host-token");
    assert.equal(received.options.redirect, "error");
    assert.equal(received.options.credentials, "include");
    assert.equal(
        received.options.body,
        JSON.stringify({ targetOrigin: "https://assistant.example" }),
    );
    assert.ok(!received.url.includes("private-host-token"));
});

test("browser Mock: only an unsupported endpoint falls back; auth errors cannot bypass handoff", async () => {
    let status = 404;
    const helper = await moduleWithBrowser(
        "../../packages/iframe-bridge/src/host/embed-ticket.ts",
        {
            location: { href: "https://host.example/work" },
            fetch: async () => ({ status, ok: false }),
        },
    );
    assert.equal(
        await helper.createWebHandoff(
            { ticketEndpoint: "/api/v1/embed/tickets" },
            "https://assistant.example",
        ),
        undefined,
    );
    status = 401;
    await assert.rejects(
        helper.createWebHandoff(
            { ticketEndpoint: "/api/v1/embed/tickets" },
            "https://assistant.example",
        ),
    );
});
