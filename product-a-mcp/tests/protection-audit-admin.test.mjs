/** 验证 protection-audit-admin 的行为与边界。 */

import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { persistProtectionAudit } from "../dist/audit/protection-audit.js";
import { handleProtectionAuditAdmin } from "../dist/http/protection-audit-admin.js";

test("signed audit admin queries are tenant-scoped, body-bound and cannot be replayed", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "audit-admin-"));
    const env = {
        PRODUCT_A_PROTECTION_AUDIT_DIR: dir,
        PRODUCT_A_TENANT_ID: "tenant-a",
        PRODUCT_A_AUDIT_AUDIENCE: "product-a-mcp",
        PRODUCT_A_AUDIT_SHARED_SECRET: "test-audit-secret-".repeat(5),
        PRODUCT_A_MCP_DELEGATION_SECRET: "test-delegation-secret-".repeat(4),
        NODE_ENV: "production",
    };
    const prior = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
    Object.assign(process.env, env);
    t.after(() => {
        for (const key of Object.keys(env)) {
            if (prior[key] === undefined) delete process.env[key];
            else process.env[key] = prior[key];
        }
        rmSync(dir, { recursive: true, force: true });
    });
    const event = {
        event: "data_protection",
        tool: "list_records",
        policyDigest: "a".repeat(64),
        status: "processed",
        masked: 1,
        removed: 0,
        policySnapshot: {
            version: "test-policy",
            rules: [{ target: "name", action: "遮盖", description: "字段值替换为 ***" }],
        },
    };
    for (const tenant of ["tenant-a", "tenant-b"])
        persistProtectionAudit(event, {
            signal: new AbortController().signal,
            authInfo: {
                token: "fixture",
                clientId: "fixture",
                scopes: [],
                extra: { tenantId: tenant, subjectId: "subject" },
            },
        });
    const body = JSON.stringify({ limit: 20 });
    const now = Math.floor(Date.now() / 1000);

    /** 签名当前状态。 */
    const sign = (overrides = {}) => {
        const claims = {
            iss: "assistant-audit",
            aud: "product-a-mcp",
            sub: "admin",
            tenant: "tenant-a",
            iat: now,
            exp: now + 30,
            jti: randomUUID(),
            digest: createHash("sha256").update(body).digest("hex"),
            ...overrides,
        };
        const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
        return `${payload}.${createHmac("sha256", env.PRODUCT_A_AUDIT_SHARED_SECRET).update(payload).digest("base64url")}`;
    };

    /** 请求当前状态。 */
    const request = (token, value = body) =>
        new Request("http://example/admin/protection-audit/query", {
            method: "POST",
            headers: { authorization: `Bearer ${token}` },
            body: value,
        });
    const token = sign();
    const response = await handleProtectionAuditAdmin(request(token));
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.items.length, 1);
    assert.equal((await handleProtectionAuditAdmin(request(token))).status, 403);
    assert.equal(
        (await handleProtectionAuditAdmin(request(sign({ tenant: "tenant-b" })))).status,
        403,
    );
    assert.equal((await handleProtectionAuditAdmin(request(sign({ aud: "other" })))).status, 403);
    assert.equal((await handleProtectionAuditAdmin(request(sign({ exp: now - 1 })))).status, 403);
    assert.equal((await handleProtectionAuditAdmin(request(sign(), '{"limit":5}'))).status, 403);
    assert.equal((await handleProtectionAuditAdmin(request(`${sign()}x`))).status, 403);
});
