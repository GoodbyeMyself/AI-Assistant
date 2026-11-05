/** 验证 business-auth 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { authenticateProductABusinessToken } from "../dist/http/business-auth.js";

test("MCP business identity is restored only from approved upstream profile", async (t) => {
    const names = [
        "PRODUCT_A_GATEWAY_BASE_URL",
        "PRODUCT_A_GATEWAY_ALLOWED_ORIGIN",
        "PRODUCT_A_GATEWAY_ALLOW_LOCAL_HTTP",
        "PRODUCT_A_TENANT_ID",
    ];
    const previous = Object.fromEntries(names.map((key) => [key, process.env[key]]));
    t.after(() => {
        for (const key of names) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    });
    Object.assign(process.env, {
        PRODUCT_A_GATEWAY_BASE_URL: "http://127.0.0.1:8080",
        PRODUCT_A_GATEWAY_ALLOWED_ORIGIN: "http://127.0.0.1:8080",
        PRODUCT_A_GATEWAY_ALLOW_LOCAL_HTTP: "true",
        PRODUCT_A_TENANT_ID: "product-a",
    });
    t.mock.method(globalThis, "fetch", async (url, init) => {
        assert.equal(String(url), "http://127.0.0.1:8080/api/auth-center/me");
        assert.equal(init.headers.Authorization, "Bearer business-test-token");
        return Response.json({
            success: true,
            data: { id: 7, username: "actual-user", status: "ENABLED" },
        });
    });
    const signal = new AbortController().signal;
    const authenticated = await authenticateProductABusinessToken("business-test-token", signal);
    assert.equal(authenticated.extra.subjectId, "7");
    assert.equal(authenticated.extra.businessAuthenticated, true);
    assert.equal(authenticated.extra.businessAdmin, false);
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({
            success: true,
            data: { id: 7, username: "actual-user", status: "ENABLED", role: "ADMIN" },
        }),
    );
    assert.equal(
        (await authenticateProductABusinessToken("business-test-token", signal)).extra
            .businessAdmin,
        true,
    );
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({
            success: true,
            data: { id: 7, username: "actual-user", status: "DISABLED" },
        }),
    );
    assert.equal(await authenticateProductABusinessToken("business-test-token", signal), undefined);
    t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
    assert.equal(await authenticateProductABusinessToken("business-test-token", signal), undefined);
    process.env.PRODUCT_A_GATEWAY_BASE_URL = "http://unapproved.example:8080";
    assert.equal(await authenticateProductABusinessToken("business-test-token", signal), undefined);
});
