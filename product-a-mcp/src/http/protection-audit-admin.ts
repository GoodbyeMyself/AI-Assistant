/** protection-audit-admin 模块；所属目录：product-a-mcp/src/http。 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { queryProtectionAudit, recordProtectionAuditAccess } from "../audit/protection-audit.js";

const querySchema = z
    .object({
        limit: z.number().int().min(1).max(100).default(20),
        before: z.string().max(256).optional(),
        tool: z
            .string()
            .regex(/^[a-z][a-z0-9_]{0,63}$/)
            .optional(),
        status: z.enum(["processed", "blocked"]).optional(),
        from: z.string().datetime().optional(),
        to: z.string().datetime().optional(),
    })
    .strict();
const claimsSchema = z
    .object({
        iss: z.literal("assistant-audit"),
        aud: z.string().min(1).max(64),
        sub: z.string().min(1).max(200),
        tenant: z.string().min(1).max(100),
        iat: z.number().int(),
        exp: z.number().int(),
        jti: z.string().uuid(),
        digest: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict();
const seen = new Map<string, number>();

/** This endpoint is independent of MCP tools and is not exposed to models. */
export async function handleProtectionAuditAdmin(request: Request): Promise<Response> {
    /** 提供denied。 */
    const denied = () =>
        Response.json(
            { error: "audit unavailable or unauthorized" },
            { status: 403, headers: { "cache-control": "no-store" } },
        );
    try {
        if (request.method !== "POST") return denied();
        const secret = process.env["PRODUCT_A_AUDIT_SHARED_SECRET"] ?? "";
        const referenceSecret = process.env["PRODUCT_A_MCP_DELEGATION_SECRET"] ?? "";
        const audience = process.env["PRODUCT_A_AUDIT_AUDIENCE"] ?? "";
        const tenant = process.env["PRODUCT_A_TENANT_ID"] ?? "";
        const directory = process.env["PRODUCT_A_PROTECTION_AUDIT_DIR"] ?? "";
        if (
            secret.length < 64 ||
            referenceSecret.length < 64 ||
            secret === referenceSecret ||
            !audience ||
            !tenant ||
            !directory
        )
            return denied();
        const token = request.headers
            .get("authorization")
            ?.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/)?.[1];
        if (!token || token.length > 4096) return denied();
        const [payload, signature] = token.split(".") as [string, string];
        const expected = createHmac("sha256", secret).update(payload).digest();
        const received = Buffer.from(signature, "base64url");
        if (received.length !== expected.length || !timingSafeEqual(received, expected))
            return denied();
        const claims = claimsSchema.parse(
            JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown,
        );
        const now = Math.floor(Date.now() / 1000);
        if (
            claims.aud !== audience ||
            claims.tenant !== tenant ||
            claims.exp <= now ||
            claims.iat > now + 5 ||
            claims.exp <= claims.iat ||
            claims.exp - claims.iat > 30
        )
            return denied();
        for (const [key, expiry] of seen) if (expiry <= now) seen.delete(key);
        if (seen.size >= 10000 || seen.has(claims.jti)) return denied();
        const body = await request.text();
        if (
            Buffer.byteLength(body) > 8192 ||
            createHash("sha256").update(body).digest("hex") !== claims.digest
        )
            return denied();
        const query = querySchema.parse(JSON.parse(body) as unknown);
        seen.set(claims.jti, claims.exp);

        /** 提供引用。 */
        const ref = (kind: string, value: string) =>
            createHmac("sha256", referenceSecret)
                .update(JSON.stringify([kind, value]))
                .digest("hex");
        const tenantRef = ref("tenant", claims.tenant);
        const actorRef = ref("actor", JSON.stringify([claims.tenant, claims.sub]));
        recordProtectionAuditAccess(directory, tenantRef, actorRef);
        const output = queryProtectionAudit(directory, {
            limit: query.limit,
            tenantRef,
            ...(query.before === undefined ? {} : { before: query.before }),
            ...(query.tool === undefined ? {} : { tool: query.tool }),
            ...(query.status === undefined ? {} : { status: query.status }),
            ...(query.from === undefined ? {} : { from: query.from }),
            ...(query.to === undefined ? {} : { to: query.to }),
        });
        return Response.json(output, { headers: { "cache-control": "no-store" } });
    } catch {
        return denied();
    }
}
