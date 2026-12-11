/** 固定平台审计拉取入口，仅接受独立服务凭据。 */

import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { readPlatformAuditPage } from "../audit/protection-audit.js";
import { authenticateDiscoveryToken } from "./discovery-auth.js";

const querySchema = z
    .object({
        afterSequence: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
        limit: z.number().int().min(1).max(100),
    })
    .strict();

/** 校验服务凭据及分页边界后读取 outbox，响应禁止缓存。 */
export async function handlePlatformAudit(request: Request): Promise<Response> {
    const headers = { "cache-control": "no-store" };
    if (request.method !== "POST")
        return Response.json({ error: "METHOD_NOT_ALLOWED" }, { status: 405, headers });

    const secret = process.env["GOVERNANCE_PLATFORM_AUDIT_TOKEN"];
    const authorization = request.headers.get("authorization");
    const digest = (value: string) => createHash("sha256").update(value).digest();
    const managementToken = authorization?.match(/^Bearer (\S+)$/i)?.[1];
    const legacyAuthorized = Boolean(
        secret &&
        secret.length >= 32 &&
        secret.length <= 512 &&
        !/\s/.test(secret) &&
        authorization &&
        timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`)),
    );
    if (!legacyAuthorized && !(managementToken && authenticateDiscoveryToken(managementToken)))
        return Response.json({ error: "UNAUTHORIZED" }, { status: 401, headers });

    const parsed = querySchema.safeParse(await request.json().catch(() => undefined));
    if (!parsed.success)
        return Response.json({ error: "INVALID_AUDIT_QUERY" }, { status: 400, headers });

    const directory = process.env["GOVERNANCE_PROTECTION_AUDIT_DIR"];
    try {
        if (!directory) throw new Error("Audit directory is not configured.");
        return Response.json(
            readPlatformAuditPage(directory, parsed.data.afterSequence, parsed.data.limit),
            { headers },
        );
    } catch {
        return Response.json({ error: "AUDIT_UNAVAILABLE" }, { status: 503, headers });
    }
}
