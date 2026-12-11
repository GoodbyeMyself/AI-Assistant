/** 验证宿主交接的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { HostHandoffService } from "../../apps/agent-server/dist/modules/identity/accounts/host-handoff.js";
import { PlatformAccountService } from "../../apps/agent-server/dist/modules/identity/accounts/service.js";
import { createApiHandler } from "../../apps/agent-server/dist/http/api.js";
import { ServiceError } from "../../apps/agent-server/dist/shared/errors.js";

const origin = "http://localhost:8080";
const host = {
    id: "business-1",
    tenantId: "business:test",
    displayName: "Host User",
    authorizationRef: "host:verified",
    permissionScopes: ["platform:admin"],
    authorizedObjectIds: [],
};
const config = {
    tenantId: "platform:test",
    browserOrigins: [origin],
    localHttp: true,
    sessionHours: 8,
};

/** 请求当前状态。 */
const request = (headers = {}) =>
    new Request(`${origin}/api/v1/auth/host-handoff`, {
        method: "POST",
        headers: { origin, "x-platform-request": "1", ...headers },
    });

/** 提供fixture。 */
function fixture() {
    const state = {
        links: new Map(),
        current: undefined,
        disabled: false,
        validHost: true,
        sessions: 0,
        calls: [],
        accounts: new Map(),
        inserted: [],
        accountLimit: false,
        expiredCookie: false,
    };

    /** 提供查询。 */
    const query = async (sql, values = []) => {
        state.calls.push(sql);
        if (sql.startsWith("SELECT account_id")) {
            const row = state.links.get(values[0]);
            return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
        }
        if (sql.startsWith("SELECT account_type FROM assistant.platform_accounts"))
            return {
                rowCount: state.disabled ? 0 : 1,
                rows: state.disabled
                    ? []
                    : [{ account_type: state.accounts.get(values[0])?.account_type ?? "local" }],
            };
        if (sql.startsWith("SELECT 1 FROM assistant.platform_accounts"))
            return { rowCount: state.disabled ? 0 : 1, rows: [] };
        if (sql.startsWith("SELECT COUNT(*)::int AS count"))
            return {
                rowCount: 1,
                rows: [{ count: state.accountLimit ? 500 : state.accounts.size }],
            };
        if (sql.startsWith("INSERT INTO assistant.platform_accounts(")) {
            state.accounts.set(values[0], {
                account_type: "host",
                role: "user",
                displayName: values[2],
            });
            state.inserted.push({ sql, values });
        }
        if (sql.startsWith("SELECT 1 FROM assistant.platform_account_sessions"))
            return { rowCount: state.current ? 1 : 0, rows: [] };
        if (sql.startsWith("SELECT 1 FROM assistant.platform_host_identities"))
            return {
                rowCount: [...state.links.values()].filter(
                    (row) => row.account_id === values[0] && row.issuer === values[1],
                ).length,
                rows: [],
            };
        if (sql.startsWith("INSERT INTO assistant.platform_host_identities"))
            state.links.set(
                values[0],
                state.links.has(values[0])
                    ? { ...state.links.get(values[0]), account_id: values[2] }
                    : { account_id: values[2], home_account_id: values[5], issuer: values[1] },
            );
        if (sql.startsWith("INSERT INTO assistant.platform_account_sessions")) state.sessions++;
        return { rowCount: 1, rows: [] };
    };
    const pool = {
        query,
        connect: async () => ({
            query,

            /** 释放当前状态。 */
            release() {},
        }),
    };
    const accounts = new PlatformAccountService(pool, config);
    accounts.hasSessionCookie = () => Boolean(state.current) || state.expiredCookie;
    accounts.authenticate = async () => {
        if (state.expiredCookie) throw new ServiceError("UNAUTHENTICATED", "expired", 401);
        return state.current;
    };
    const identity = {
        authenticate: async () => {
            if (!state.validHost)
                throw Object.assign(new Error("revoked"), { code: "UNAUTHENTICATED" });
            return host;
        },
        issueTemporaryCredential: () => "embed_temporary",
    };
    const service = new HostHandoffService(pool, accounts, identity, "issuer-a", "host.example");
    return { state, pool, accounts, identity, service };
}

/** 提供平台。 */
const platform = (id = "platform-user:one") => ({
    ...host,
    id,
    tenantId: "platform:test",
    permissionScopes: [],
    authorizationRef: "platform-account:digest",
});

test("Mock: host MCP grants are persisted with the resolved account before session commit; replay never persists twice", async () => {
    const { service, state } = fixture();
    let prepared = 0,
        persisted = 0;
    service.prepareMcpGrants = async (actor) => {
        prepared++;
        assert.equal(actor.id, host.id);
        return async (client, accountId) => {
            persisted++;
            assert.ok(state.accounts.has(accountId));
            assert.equal(state.calls.includes("COMMIT"), false);
            await client.query("MOCK_PERSIST_HOST_GRANT");
        };
    };
    const { ticket } = await service.create(request(), origin);
    await service.exchange(ticket, request(), false);
    await assert.rejects(service.exchange(ticket, request(), false));
    assert.equal(prepared, 1);
    assert.equal(persisted, 1);
    assert.ok(state.calls.indexOf("MOCK_PERSIST_HOST_GRANT") < state.calls.indexOf("COMMIT"));
});

test("Mock: failed MCP persistence rolls back instead of returning a logged-in cookie", async () => {
    const { service, state } = fixture();
    service.prepareMcpGrants = async () => async () => {
        throw Error("storage failure");
    };
    const { ticket } = await service.create(request(), origin);
    await assert.rejects(service.exchange(ticket, request(), false), /storage failure/);
    assert.ok(state.calls.includes("ROLLBACK"));
    assert.equal(state.calls.includes("COMMIT"), false);
});

test("Mock: first host exchange provisions an ordinary passwordless user and subsequent visits reuse it", async () => {
    const { service, state } = fixture();
    const first = await service.create(request(), origin);
    const cookie = await service.exchange(first.ticket, request(), false);
    assert.match(cookie, /HttpOnly/);
    assert.equal(state.accounts.size, 1);
    const row = [...state.links.values()][0];
    assert.equal(row.account_id, row.home_account_id);
    assert.equal(state.accounts.get(row.account_id).role, "user");
    assert.equal(state.accounts.get(row.account_id).account_type, "host");
    assert.equal(state.inserted[0].values[3], "host-only");
    assert.ok(state.inserted[0].sql.includes("'user','host'"));
    assert.ok(!state.inserted[0].values.includes(host.id));
    await service.exchange((await service.create(request(), origin)).ticket, request(), false);
    assert.equal(state.accounts.size, 1);
    assert.equal([...state.links.values()][0].account_id, row.account_id);
});

test("Mock: expired platform cookies do not block verified direct host login", async () => {
    const { service, state } = fixture();
    state.expiredCookie = true;
    await service.exchange((await service.create(request(), origin)).ticket, request(), false);
    assert.equal(state.accounts.size, 1);
});

test("Mock: unrelated current local account requires an explicit switch or optional association", async () => {
    const { service, state } = fixture();
    state.current = platform();
    const ticket = (await service.create(request(), origin)).ticket;
    const info = await service.inspect(ticket, request());
    assert.equal(info.conflict, true);
    assert.equal(info.canLink, true);
    await assert.rejects(service.exchange(ticket, request(), false), { code: "ACCOUNT_CONFLICT" });
    assert.equal(state.accounts.size, 0);
    await service.exchange(
        (await service.create(request(), origin)).ticket,
        request(),
        false,
        true,
    );
    assert.equal(state.accounts.size, 1);
    assert.notEqual([...state.links.values()][0].account_id, state.current.id);
});

test("Mock: account limit and disabled existing host identity cannot be bypassed by provisioning again", async () => {
    const { service, state } = fixture();
    state.accountLimit = true;
    await assert.rejects(
        service.exchange((await service.create(request(), origin)).ticket, request(), false),
        { code: "ACCOUNT_LIMIT" },
    );
    assert.equal(state.accounts.size, 0);
    state.accountLimit = false;
    await service.exchange((await service.create(request(), origin)).ticket, request(), false);
    state.disabled = true;
    await assert.rejects(
        service.exchange((await service.create(request(), origin)).ticket, request(), false),
        { code: "INVALID_HANDOFF" },
    );
    assert.equal(state.accounts.size, 1);
});

test("Mock: handoff validates approved destinations and CSRF before touching persistence", async () => {
    const { service, state } = fixture();
    await assert.rejects(service.create(request(), "https://evil.example"), { code: "FORBIDDEN" });
    const { ticket } = await service.create(request(), origin);
    await assert.rejects(service.inspect(ticket, request({ origin: "https://evil.example" })), {
        code: "FORBIDDEN",
    });
    await assert.rejects(service.inspect(ticket, request({ "x-platform-request": "0" })), {
        code: "FORBIDDEN",
    });
    await assert.rejects(service.inspect("invalid", request()), { code: "INVALID_HANDOFF" });
    assert.equal(state.calls.length, 0);
});

test("Mock: first association requires a platform session; names and host roles never create accounts", async () => {
    const { service, state } = fixture();
    const { ticket } = await service.create(request(), origin);
    assert.deepEqual(await service.inspect(ticket, request()), {
        sourceName: "host.example",
        displayName: "Host User",
        linked: false,
        conflict: false,
        canLink: false,
    });
    await assert.rejects(service.exchange(ticket, request(), true), { code: "UNAUTHENTICATED" });
    assert.equal(state.links.size, 0);
    state.current = platform();
    const cookie = await service.exchange(ticket, request(), true);
    assert.match(cookie, /HttpOnly; SameSite=Strict/);
    assert.equal(state.links.size, 1);
    assert.equal(state.sessions, 1);
    assert.ok(
        !state.calls.some((sql) => sql.startsWith("INSERT INTO assistant.platform_accounts(")),
    );
    await assert.rejects(service.exchange(ticket, request(), true), { code: "INVALID_HANDOFF" });
});

test("Mock: linked host can login without a platform cookie; concurrent replay creates only one session", async () => {
    const { service, state } = fixture();
    state.current = platform();
    await service.exchange((await service.create(request(), origin)).ticket, request(), true);
    state.current = undefined;
    const { ticket } = await service.create(request(), origin);
    const results = await Promise.allSettled([
        service.exchange(ticket, request(), false),
        service.exchange(ticket, request(), false),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(state.sessions, 2);
});

test("Mock: another platform account, disabled account and revoked host are refused", async () => {
    const { service, state } = fixture();
    state.current = platform();
    await service.exchange((await service.create(request(), origin)).ticket, request(), true);
    state.current = platform("platform-user:other");
    await assert.rejects(
        service.exchange((await service.create(request(), origin)).ticket, request(), false),
        { code: "ACCOUNT_CONFLICT" },
    );
    state.current = undefined;
    state.disabled = true;
    await assert.rejects(
        service.exchange((await service.create(request(), origin)).ticket, request(), false),
        { code: "INVALID_HANDOFF" },
    );
    const { ticket } = await service.create(request(), origin);
    state.validHost = false;
    await assert.rejects(service.inspect(ticket, request()), { code: "UNAUTHENTICATED" });
    assert.equal(state.sessions, 1);
});

test("Mock: handoff expiration and issuer isolation do not reuse previous links", async (t) => {
    const { service, state, pool, accounts, identity } = fixture();
    state.current = platform();
    await service.exchange((await service.create(request(), origin)).ticket, request(), true);
    const other = new HostHandoffService(pool, accounts, identity, "issuer-b", "host.example");
    assert.equal(
        (await other.inspect((await other.create(request(), origin)).ticket, request())).linked,
        false,
    );
    const { ticket } = await service.create(request(), origin);
    const now = Date.now();
    t.mock.method(Date, "now", () => now + 301_000);
    await assert.rejects(service.inspect(ticket, request()), { code: "INVALID_HANDOFF" });
});

test("Mock: a code is bound to its chosen origin even when another origin is also approved", async () => {
    const { service, accounts } = fixture();
    accounts.config.browserOrigins = [origin, "http://localhost:8081"];
    const { ticket } = await service.create(request(), origin);
    await assert.rejects(service.inspect(ticket, request({ origin: "http://localhost:8081" })), {
        code: "INVALID_HANDOFF",
    });
    assert.equal((await service.inspect(ticket, request())).linked, false);
});

test("HTTP Mock: handoff exchange is routed before platform login; mutations require CSRF", async () => {
    const { service, accounts, state } = fixture();
    const handler = createApiHandler({ identity: {}, service: {}, accounts, hostHandoff: service });
    const { ticket } = await service.create(request(), origin);
    const response = await handler(
        new Request(`${origin}/api/v1/auth/host-handoff`, {
            method: "POST",
            headers: { origin, "x-platform-request": "1" },
            body: JSON.stringify({ ticket, action: "inspect" }),
        }),
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).linked, false);
    const denied = await handler(
        new Request(`${origin}/api/v1/auth/host-handoff`, {
            method: "POST",
            body: JSON.stringify({ ticket, action: "link" }),
        }),
    );
    assert.equal(denied.status, 403);
    assert.equal(state.sessions, 0);
    const direct = await handler(
        new Request(`${origin}/api/v1/auth/host-handoff`, {
            method: "POST",
            headers: { origin, "x-platform-request": "1" },
            body: JSON.stringify({ ticket, action: "exchange" }),
        }),
    );
    assert.equal(direct.status, 200);
    assert.match(direct.headers.get("set-cookie"), /HttpOnly/);
    assert.equal(state.accounts.size, 1);
    assert.equal([...state.accounts.values()][0].role, "user");
});
