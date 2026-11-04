/** write-governance 模块；所属目录：product-a-mcp/src/security。 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
    openSync,
    closeSync,
    writeFileSync,
    readFileSync,
    readdirSync,
    mkdirSync,
    renameSync,
    fsyncSync,
} from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import type { ProductAAuthSource } from "../api/auth-source.js";

/** 提供canonical。 */
export function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value !== null && typeof value === "object")
        return `{${Object.keys(value)
            .sort()
            .map(
                (key) =>
                    `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`,
            )
            .join(",")}}`;
    return JSON.stringify(value);
}

/** 计算摘要：当前状态。 */
export const digest = (value: unknown) =>
    createHash("sha256").update(canonical(value)).digest("hex");
const approvalSchema = z
    .object({
        key: z.string().regex(/^[a-f0-9]{64}$/),
        tool: z.string(),
        inputDigest: z.string(),
        tokenDigest: z.string(),
        expires: z.number().int(),
        signature: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict();

/** Signed by the platform only after a persisted user approval; no model-controlled approval flags. */
export function requireWriteApproval(
    tool: string,
    input: unknown,
    auth: ProductAAuthSource,
): string {
    const secret = process.env["PRODUCT_A_MCP_DELEGATION_SECRET"];
    if (!secret || secret.length < 64 || auth.authInfo?.extra?.["businessAuthenticated"] !== true)
        throw new Error("Business write approval required.");
    const { signature, ...payload } = approvalSchema.parse(auth.writeApproval);
    const expected = createHmac("sha256", secret).update(canonical(payload)).digest();
    if (
        !timingSafeEqual(expected, Buffer.from(signature, "hex")) ||
        payload.tool !== tool ||
        payload.inputDigest !== digest(input) ||
        payload.tokenDigest !== digest(auth.authInfo.token) ||
        payload.expires <= Date.now() ||
        payload.expires > Date.now() + 610000
    )
        throw new Error("Invalid write approval.");
    return payload.key;
}

/** A pending receipt is never retried automatically, even following a process crash or uncertain response. */
export function beginWrite(
    key: string,
    tool: string,
    input: unknown,
    auth: ProductAAuthSource,
): { cached?: Record<string, unknown>; complete: (result: Record<string, unknown>) => void } {
    const directory = process.env["PRODUCT_A_WRITE_RECEIPTS_DIR"];
    if (!directory) throw new Error("Persistent write receipts are not configured.");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const identity = auth.authInfo?.extra;
    const file = resolve(
        directory,
        digest([identity?.["subjectId"], identity?.["tenantId"], key]) + ".json",
    );
    const inputDigest = digest([tool, input]);
    let descriptor: number;
    try {
        descriptor = openSync(file, "wx", 0o600);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const receipt = JSON.parse(readFileSync(file, "utf8")) as {
            inputDigest: string;
            status: string;
            result?: Record<string, unknown>;
        };
        if (
            receipt.inputDigest !== inputDigest ||
            receipt.status !== "completed" ||
            !receipt.result
        )
            throw new Error(
                "Write is pending, uncertain, or conflicts with its receipt. Reconcile manually.",
            );
        return { cached: receipt.result, complete: () => undefined };
    }
    try {
        writeFileSync(
            descriptor,
            JSON.stringify({ inputDigest, status: "pending", createdAt: new Date().toISOString() }),
        );
        fsyncSync(descriptor);
    } finally {
        closeSync(descriptor);
    }
    if (readdirSync(directory).length > 10000)
        throw new Error("Receipt capacity reached; reconcile and archive before continuing.");
    return {
        /** 完成当前状态。 */
        complete(result) {
            const temp = file + ".completed";
            const fd = openSync(temp, "wx", 0o600);
            try {
                writeFileSync(fd, JSON.stringify({ inputDigest, status: "completed", result }));
                fsyncSync(fd);
            } finally {
                closeSync(fd);
            }
            renameSync(temp, file);
        },
    };
}
