/** 验证上下文的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { defaultDevContext, parseDevContext } from "../../apps/dev-host/src/context/dev-context.ts";
import { MockContextAuthorizer } from "../../apps/agent-server/dist/modules/context/context-service.js";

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
