/** 验证HTTPprofile身份的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { HttpProfileIdentityProvider } from "../../apps/agent-server/dist/modules/identity/http-profile-identity.js";
import { createAgentApplication } from "../../apps/agent-server/dist/composition/create-application.js";
import { FakeStreamingChatModel } from "@langchain/core/utils/testing";
import { withPlatformAccounts } from "../../apps/agent-server/dist/modules/identity/accounts/service.js";

test("missing identity configuration rejects anonymous and former built-in Mock tokens", async () => {
    const app = await createAgentApplication({
        model: new FakeStreamingChatModel({ responses: [] }),
    });
    try {
        for (const token of [
            undefined,
            "mock-token-user-a",
            "mock-token-user-b",
            "mock-token-admin",
            "untrusted-token",
        ]) {
            for (const path of ["identity", "sessions"]) {
                const response = await app.handler(
                    new Request(`http://localhost/api/v1/${path}`, {
                        headers: token ? { authorization: `Bearer ${token}` } : {},
                    }),
                );
                assert.equal(
                    response.status,
                    401,
                    `${path} must not accept ${token ?? "anonymous"}`,
                );
            }
        }
        assert.equal(
            (await app.handler(new Request("http://localhost/api/v1/openapi.json"))).status,
            200,
        );
        assert.throws(() => app.identity.issueTemporaryCredential({ id: "invented" }));
    } finally {
        await app.dispose();
    }
});

const config = {
    endpoint: "http://127.0.0.1:8080/profile",
    allowedOrigin: "http://127.0.0.1:8080",
    cookieName: "test_cookie",
    tenantId: "deployment-test",
    localHttp: true,
    idPath: "data.id",
    displayNamePath: "data.name",
    statusPath: "data.status",
    activeStatus: "ACTIVE",
};

test("platform account administration remains independent from an upstream ADMIN identity", async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({
            data: { id: 12, name: "Business Admin", role: "ADMIN", status: "ACTIVE" },
        }),
    );
    const platformAdmin = {
        id: "platform-admin",
        tenantId: "platform:test",
        displayName: "Platform Admin",
        permissionScopes: ["platform:admin"],
        authorizedObjectIds: [],
        authorizationRef: "platform-account:test-session",
    };
    const provider = withPlatformAccounts(new HttpProfileIdentityProvider(config), {
        hasSessionCookie: () => true,
        authenticate: async () => platformAdmin,
    });
    const request = new Request("http://localhost/api/v1/identity", {
        headers: { cookie: "platform=test" },
    });
    assert.deepEqual((await provider.authenticate(null, request)).permissionScopes, [
        "platform:admin",
    ]);
    assert.deepEqual(
        (await provider.authenticate("Bearer test-business-token", request)).permissionScopes,
        [],
    );
});

test("trusted cookie profile produces no plaintext credential and binds MCP to the same identity", async (t) => {
    t.mock.method(globalThis, "fetch", async (_url, init) => {
        assert.equal(init.headers.Authorization, "Bearer original-test-jwt");
        assert.equal(init.redirect, "error");
        return Response.json({
            data: { id: 12, name: "Test User", role: "USER", status: "ACTIVE" },
        });
    });
    const provider = new HttpProfileIdentityProvider(config);
    const principal = await provider.authenticate(
        null,
        new Request("http://127.0.0.1:8080/api/v1/embed/tickets", {
            headers: { cookie: "test_cookie=original-test-jwt", origin: "http://127.0.0.1:8080" },
        }),
    );
    assert.equal(principal.id, "12");
    assert.deepEqual(principal.permissionScopes, []);
    assert.ok(!JSON.stringify(principal).includes("original-test-jwt"));
    const opaque = provider.issueTemporaryCredential(principal);
    assert.equal((await provider.authenticate(`Bearer ${opaque}`)).id, "12");
    assert.equal(
        await provider.credentialFor({
            principalId: "12",
            tenantId: config.tenantId,
            authorizationRef: principal.authorizationRef,
        }),
        "original-test-jwt",
    );
    await assert.rejects(
        provider.credentialFor({
            principalId: "other",
            tenantId: config.tenantId,
            authorizationRef: principal.authorizationRef,
        }),
    );
});

test("cookie authentication blocks cross-origin mutations and disabled or expired upstream sessions", async (t) => {
    const provider = new HttpProfileIdentityProvider(config);
    await assert.rejects(
        provider.authenticate(
            null,
            new Request("http://127.0.0.1:8080/api/v1/embed/tickets", {
                headers: { cookie: "test_cookie=token", origin: "http://unapproved.example" },
            }),
        ),
    );
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({ data: { id: 12, name: "User", role: "ADMIN", status: "DISABLED" } }),
    );
    await assert.rejects(provider.authenticate("Bearer token"));
    t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
    await assert.rejects(provider.authenticate("Bearer token"));
});

test("identity endpoint must match explicit deployment origin and transport", () => {
    assert.throws(
        () => new HttpProfileIdentityProvider({ ...config, allowedOrigin: "http://other.example" }),
    );
    assert.throws(() => new HttpProfileIdentityProvider({ ...config, localHttp: false }));
});

test("business identities never gain platform scopes and obsolete role configuration is rejected", async (t) => {
    let role = "ADMIN";
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({
            data: {
                id: 12,
                name: "User",
                role,
                status: "ACTIVE",
                permissionScopes: ["platform:admin"],
            },
        }),
    );
    const provider = new HttpProfileIdentityProvider(config);
    for (const nextRole of ["ADMIN", "USER", "SUPER_ADMIN"]) {
        role = nextRole;
        const principal = await provider.authenticate("Bearer test-token");
        assert.deepEqual(principal.permissionScopes, []);
        assert.deepEqual(
            (await provider.authenticate(`Bearer ${provider.issueTemporaryCredential(principal)}`))
                .permissionScopes,
            [],
        );
        assert.equal(
            await provider.credentialFor({
                principalId: principal.id,
                tenantId: principal.tenantId,
                authorizationRef: principal.authorizationRef,
            }),
            "test-token",
        );
    }
    for (const field of [
        "rolePath",
        "adminRoles",
        "traceArchiveRoles",
        "traceAlertRoles",
        "traceKeyRoles",
        "traceContentRoles",
        "traceExportRoles",
        "traceRetentionRoles",
    ]) {
        assert.throws(
            () =>
                new HttpProfileIdentityProvider({
                    ...config,
                    [field]: field === "rolePath" ? "data.role" : ["ADMIN"],
                }),
        );
    }
    assert.equal(provider.config.configVersion, 2);
    assert.throws(() => new HttpProfileIdentityProvider({ ...config, configVersion: 1 }));
});
