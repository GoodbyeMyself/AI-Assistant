/** 验证平台账号的行为与边界。 */

import { ServiceError } from "../../apps/agent-server/dist/shared/errors.js";
import { InMemoryAgentStore } from "../../apps/agent-server/dist/modules/session/persistence/store.js";
import assert from "node:assert/strict";
import test from "node:test";
import {
    hashPassword,
    verifyPassword,
} from "../../apps/agent-server/dist/modules/identity/accounts/password.js";
import { platformAccountsConfigSchema } from "../../apps/agent-server/dist/modules/identity/accounts/config.js";
import {
    PlatformAccountService,
    withPlatformAccounts,
} from "../../apps/agent-server/dist/modules/identity/accounts/service.js";
import { createApiHandler } from "../../apps/agent-server/dist/http/api.js";

const config = platformAccountsConfigSchema.parse({
    tenantId: "platform:test",
    browserOrigins: ["http://localhost:8080"],
    localHttp: true,
});
test("password hashes are salted, versioned and reject wrong or malformed credentials", async () => {
    const password = "test-only-password-123";
    const [first, second] = await Promise.all([hashPassword(password), hashPassword(password)]);
    assert.notEqual(first, second);
    assert.ok(!first.includes(password));
    assert.equal(await verifyPassword(password, first), true);
    assert.equal(await verifyPassword(password + "wrong", first), false);
    assert.equal(await verifyPassword(password, "invalid"), false);
});
test("account configuration permits only explicit secure origins and opt-in loopback HTTP", () => {
    assert.throws(() =>
        platformAccountsConfigSchema.parse({ ...config, browserOrigins: ["http://evil.example"] }),
    );
    assert.throws(() => platformAccountsConfigSchema.parse({ ...config, localHttp: false }));
    assert.throws(() => platformAccountsConfigSchema.parse({ ...config, tenantId: "product-a" }));
    assert.throws(() =>
        platformAccountsConfigSchema.parse({
            ...config,
            browserOrigins: ["https://example.com/path"],
        }),
    );
});
test("cross-origin and missing-CSRF mutations fail before database access", async () => {
    const accounts = new PlatformAccountService(
        {
            query: () => {
                throw new Error("database must not be used");
            },
        },
        config,
    );
    for (const headers of [
        {},
        { origin: "https://evil.example", "x-platform-request": "1" },
        { origin: "http://localhost:8080" },
        {
            origin: "http://localhost:8080",
            "x-platform-request": "1",
            "sec-fetch-site": "cross-site",
        },
    ]) {
        await assert.rejects(
            accounts.login(
                { username: "admin", password: "test-password" },
                new Request("http://localhost/api/v1/auth/login", { method: "POST", headers }),
            ),
            { code: "FORBIDDEN" },
        );
    }
    assert.match(accounts.cookie("a".repeat(64)), /HttpOnly; SameSite=Strict/);
    const secure = new PlatformAccountService(
        {},
        { ...config, localHttp: false, browserOrigins: ["https://assistant.example"] },
    );
    assert.match(secure.cookie("a".repeat(64)), /; Secure$/);
});
test("invalid platform cookie cannot downgrade to a legacy business session", async () => {
    let legacyCalls = 0;
    const legacy = {
        authenticate: async () => {
            legacyCalls++;
            return {
                id: "business-user",
                permissionScopes: ["platform:admin", "platform:trace-content", "business:read"],
            };
        },
        issueTemporaryCredential: () => "legacy-ticket",
    };
    const accounts = {
        hasSessionCookie: () => true,
        authenticate: async () => {
            throw Object.assign(new Error("expired"), { code: "UNAUTHENTICATED" });
        },
    };
    const provider = withPlatformAccounts(legacy, accounts);
    await assert.rejects(
        provider.authenticate(null, new Request("http://localhost/api/v1/identity")),
        { code: "UNAUTHENTICATED" },
    );
    assert.equal(legacyCalls, 0);
    assert.equal(
        (await provider.authenticate(null, new Request("http://localhost/api/v1/embed/tickets")))
            .id,
        "business-user",
    );
    assert.equal(legacyCalls, 1);
    assert.equal(
        (
            await provider.authenticate(
                null,
                new Request("http://localhost/api/v1/embed/web-tickets"),
            )
        ).id,
        "business-user",
    );
    assert.equal(legacyCalls, 2);
    assert.equal(
        (await provider.authenticate("Bearer trusted-business-token")).id,
        "business-user",
    );
    assert.deepEqual(
        (await provider.authenticate("Bearer trusted-business-token")).permissionScopes,
        ["business:read"],
    );
    assert.throws(
        () => provider.issueTemporaryCredential({ authorizationRef: "platform-account:hash" }),
        { code: "FORBIDDEN" },
    );
});
test("auth account endpoints never accept legacy admin identity", async () => {
    let legacyCalls = 0;
    const handler = createApiHandler({
        identity: {
            authenticate: async () => {
                legacyCalls++;
                return { permissionScopes: ["platform:admin"] };
            },
        },
        service: {},
        accounts: {
            authenticate: async () => {
                throw new ServiceError("UNAUTHENTICATED", "No platform account session.", 401);
            },
        },
    });
    const response = await handler(
        new Request("http://localhost/api/v1/auth/users", {
            headers: { authorization: "Bearer legacy-admin" },
        }),
    );
    assert.equal(response.status, 401);
    assert.equal(legacyCalls, 0);
    const disabled = createApiHandler({ identity: {}, service: {} });
    assert.deepEqual(
        await (await disabled(new Request("http://localhost/api/v1/auth/config"))).json(),
        { platformAccounts: false, hostHandoff: false },
    );
});

test("a new platform account never inherits same-name business sessions or another tenant", () => {
    const store = new InMemoryAgentStore("test@1");
    const old = {
        id: "12",
        tenantId: "product-a",
        displayName: "Same Name",
        permissionScopes: [],
        authorizedObjectIds: [],
        authorizationRef: "http:old",
    };
    const account = {
        ...old,
        id: "platform-user:new",
        tenantId: "platform:test",
        authorizationRef: "platform-account:hash",
    };
    const session = store.createSession(old, "standalone");
    assert.throws(() => store.requireSession(session.id, account), { code: "NOT_FOUND" });
    assert.throws(() => store.requireSession(session.id, { ...old, tenantId: "platform:test" }), {
        code: "NOT_FOUND",
    });
});

test("platform-only chat receives no business tools and needs no business authorization", async () => {
    const { createAgentApplication } =
        await import("../../apps/agent-server/dist/composition/create-application.js");
    const { BudgetedFakeStreamingChatModel } = await import("../helpers/budgeted-model.mjs");
    const { AIMessage } = await import("@langchain/core/messages");
    let snapshots = 0;
    const app = await createAgentApplication({
        model: new BudgetedFakeStreamingChatModel({
            responses: [new AIMessage("Mock platform-only reply")],
        }),
        dynamicMcp: {
            tools: [],
            serverStatuses: [],
            toolStatuses: [],
            close: async () => {},
            snapshot: async () => {
                snapshots++;
                // 真实运行时按连接隔离失败；平台专用账号没有任何业务工具。
                return { tools: [], version: "platform-only" };
            },
        },
    });
    const principal = {
        id: "platform-user:test",
        tenantId: "platform:test",
        displayName: "Account",
        permissionScopes: [],
        authorizedObjectIds: [],
        authorizationRef: "platform-account:test",
    };
    try {
        const session = await app.service.createSession({ mode: "standalone" }, principal);
        const snapshotId = crypto.randomUUID();
        app.store.saveSnapshot({
            id: snapshotId,
            version: 1,
            ownerId: principal.id,
            tenantId: principal.tenantId,
            mode: "standalone",
            capturedAt: new Date().toISOString(),
            context: {
                user: { id: principal.id, displayName: principal.displayName },
                permissions: { scopes: [] },
            },
        });
        const run = await app.service.createRun(
            session.id,
            {
                message: "hello",
                contextSnapshotId: snapshotId,
                clientRequestId: "platform-only-run",
            },
            principal,
        );
        await app.runner.wait(run.id);
        assert.equal(app.store.requireRun(run.id, principal).status, "completed");
        // 运行会请求一次元数据快照以装载已批准的静态资料，但不得因此获得业务工具。
        assert.equal(snapshots, 1);
    } finally {
        await app.dispose();
    }
});
