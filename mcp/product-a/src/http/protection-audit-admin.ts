/**
 * 管理员 HTTP 接口：POST `/admin/protection-audit/query`。
 * 使用业务 Bearer 校验管理员身份后查询脱敏审计 SQLite。
 */

import { createHmac } from "node:crypto";
import { z } from "zod";
import { authenticateProductABusinessToken } from "./business-auth.js";
import { auditReferenceSecret } from "../audit/reference-secret.js";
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

/** 独立审计接口使用正常业务 Bearer，并由业务身份确认管理员权限。 */
export async function handleProtectionAuditAdmin(request: Request): Promise<Response> {
    const denied = () =>
        Response.json(
            { error: "audit unavailable or unauthorized" },
            { status: 403, headers: { "cache-control": "no-store" } },
        );

    try {
        if (request.method !== "POST") {
            return denied();
        }

        const token = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
        if (!token || token.length > 8192) {
            return denied();
        }

        const auth = await authenticateProductABusinessToken(token, request.signal);
        const tenant = process.env["PRODUCT_A_TENANT_ID"] ?? "product-a";
        const directory = process.env["PRODUCT_A_PROTECTION_AUDIT_DIR"];

        if (
            !directory ||
            auth?.extra?.["businessAdmin"] !== true ||
            auth.extra["tenantId"] !== tenant ||
            typeof auth.extra["subjectId"] !== "string"
        ) {
            return denied();
        }

        const body = await request.text();
        if (Buffer.byteLength(body) > 8192) {
            return denied();
        }

        const query = querySchema.parse(JSON.parse(body) as unknown);
        const secret = auditReferenceSecret(directory);

        const ref = (kind: string, value: string) =>
            createHmac("sha256", secret)
                .update(JSON.stringify([kind, value]))
                .digest("hex");

        const tenantRef = ref("tenant", tenant);
        const actorRef = ref("actor", JSON.stringify([tenant, auth.extra["subjectId"]]));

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
