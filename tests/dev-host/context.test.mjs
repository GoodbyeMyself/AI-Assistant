/** 验证上下文的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { defaultDevContext, parseDevContext } from "../../apps/dev-host/src/context/dev-context.ts";
import {
    ContextService,
    MockContextAuthorizer,
    PlatformContextAuthorizer,
} from "../../apps/agent-server/dist/modules/context/context-service.js";

const principal = {
    id: "example-user",
    displayName: "Example",
    tenantId: "example-tenant",
    permissionScopes: [],
    authorizedObjectIds: [],
    authorizationRef: "example-ref",
};

test("default dev-host page survives the existing server Context normalization", async () => {
    const normalized = await new MockContextAuthorizer().normalize(
        parseDevContext(defaultDevContext),
        principal,
    );
    assert.equal(normalized.page.type, "debug-page");
    assert.equal(normalized.page.route, "/debug/workspace");
});

test("rejects a page without type instead of claiming it has been applied", () => {
    assert.throws(
        () => parseDevContext({ page: { route: "/debug/workspace", title: "Example" } }),
        /page.type/,
    );
});

test("rejects incomplete object context without granting object authorization", () => {
    assert.throws(() => parseDevContext({ object: { rawId: "example-id" } }), /object.type/);
});

test("platform preserves page context and owner while dropping an unauthorized object", async () => {
    const service = new ContextService(new PlatformContextAuthorizer());
    const input = {
        page: { type: "detail" },
        object: { type: "dataset", rawId: "example-id", name: "Example object" },
    };
    const snapshot = await service.create(input, "assistant", principal);
    assert.equal(snapshot.ownerId, principal.id);
    assert.equal(snapshot.tenantId, principal.tenantId);
    assert.deepEqual(snapshot.context.page, input.page);
    assert.equal(snapshot.context.object, undefined);

    const authorized = await service.create(input, "assistant", {
        ...principal,
        authorizedObjectIds: ["example-id"],
    });
    assert.equal(authorized.context.object.id, "example-id");
    await assert.rejects(new MockContextAuthorizer().normalize(input, principal), {
        code: "FORBIDDEN",
    });
});
