/** 旧审计入口退役回归：任何业务角色或服务凭据均不能从此读取记录。 */

import assert from "node:assert/strict";
import test from "node:test";
import { handleProtectionAuditAdmin } from "../dist/http/protection-audit-admin.js";

test("retired audit endpoint does not authenticate business roles or read historical records", async (t) => {
    t.mock.method(globalThis, "fetch", async () => {
        throw new Error("Must not contact business identity or API");
    });
    for (const token of [undefined, "admin-token", "user-token", "discovery-token", "invalid"]) {
        const response = handleProtectionAuditAdmin(
            new Request("http://localhost/admin/protection-audit/query", {
                method: "POST",
                headers: token ? { authorization: `Bearer ${token}` } : {},
            }),
        );
        assert.equal(response.status, 410);
        assert.equal(response.headers.get("cache-control"), "no-store");
        const body = await response.json();
        assert.equal(body.error, "AUDIT_ENDPOINT_RETIRED");
        assert.equal(body.items, undefined);
    }
});
