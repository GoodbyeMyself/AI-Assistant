/** 正常业务认证的审计权限与租户隔离回归；不需要平台共享密钥。 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { persistProtectionAudit } from "../dist/audit/protection-audit.js";
import { handleProtectionAuditAdmin } from "../dist/http/protection-audit-admin.js";

test("normal business admin token reads tenant audit; ordinary/invalid tokens are denied", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "normal-audit-"));
    const values = {
        PRODUCT_A_PROTECTION_AUDIT_DIR: directory,
        PRODUCT_A_TENANT_ID: "tenant-a",
        PRODUCT_A_GATEWAY_BASE_URL: "https://business.example",
        PRODUCT_A_GATEWAY_ALLOWED_ORIGIN: "https://business.example",
        NODE_ENV: "production",
    };
    const names = [
        ...Object.keys(values),
        "PRODUCT_A_MCP_DELEGATION_SECRET",
        "PRODUCT_A_AUDIT_REFERENCE_SECRET",
        "PRODUCT_A_AUDIT_SHARED_SECRET",
    ];
    const old = Object.fromEntries(names.map((key) => [key, process.env[key]]));
    for (const key of names) delete process.env[key];
    Object.assign(process.env, values);
    t.after(() => {
        for (const key of names)
            old[key] === undefined ? delete process.env[key] : (process.env[key] = old[key]);
        rmSync(directory, { recursive: true, force: true });
    });
    t.mock.method(globalThis, "fetch", async (_url, options) => {
        const token = options.headers.Authorization;
        if (token === "Bearer invalid") return new Response(null, { status: 401 });
        return Response.json({
            success: true,
            data: {
                id: 7,
                username: "user",
                status: "ENABLED",
                role: token === "Bearer admin-token" ? "ADMIN" : "USER",
            },
        });
    });
    const event = {
        event: "data_protection",
        tool: "list_records",
        policyDigest: "a".repeat(64),
        status: "processed",
        masked: 1,
        removed: 0,
        policySnapshot: {
            version: "test",
            rules: [{ target: "name", action: "mask", description: "masked" }],
        },
    };
    for (const tenantId of ["tenant-a", "tenant-b"])
        persistProtectionAudit(event, {
            signal: new AbortController().signal,
            authInfo: {
                token: "fixture",
                clientId: "test",
                scopes: [],
                extra: { tenantId, subjectId: "7" },
            },
        });
    const request = (token, body = { limit: 20 }) =>
        new Request("https://mcp.example/admin/protection-audit/query", {
            method: "POST",
            headers: { authorization: `Bearer ${token}` },
            body: JSON.stringify(body),
        });
    for (const token of ["ordinary-token", "invalid"])
        assert.equal((await handleProtectionAuditAdmin(request(token))).status, 403);
    const response = await handleProtectionAuditAdmin(request("admin-token"));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).items.length, 1);
    assert.equal(
        (await handleProtectionAuditAdmin(request("admin-token", { limit: 101 }))).status,
        403,
    );
});
