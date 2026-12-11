/**
 * 写操作幂等与收据：基于主体/租户/写键的文件锁，
 * pending 状态不自动重试，避免不确定重复提交。
 */

import { createHash, randomUUID } from "node:crypto";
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
import type { GovernanceAuthSource } from "../api/auth-source.js";

/** 对 JSON 可序列化值做键排序后的 canonical 字符串，用于稳定 digest。 */
export function canonical(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map(canonical).join(",")}]`;
    }

    if (value !== null && typeof value === "object") {
        return `{${Object.keys(value)
            .sort()
            .map(
                (key) =>
                    `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`,
            )
            .join(",")}}`;
    }

    return JSON.stringify(value);
}

/** 对 canonical 字符串计算 SHA-256 十六进制 digest。 */
export const digest = (value: unknown) =>
    createHash("sha256").update(canonical(value)).digest("hex");

/** 仅验证业务身份并生成幂等键；操作权限由原业务 API 强制校验。 */
export function writeReceiptKey(auth: GovernanceAuthSource): string {
    if (
        auth.authInfo?.extra?.["businessAuthenticated"] !== true ||
        auth.authInfo?.extra?.["purpose"] !== "tool"
    ) {
        throw new Error("Authenticated business identity required.");
    }

    if (
        auth.writeKey !== undefined &&
        (typeof auth.writeKey !== "string" || !/^[a-f0-9]{64}$/.test(auth.writeKey))
    ) {
        throw new Error("Invalid write idempotency key.");
    }

    return typeof auth.writeKey === "string" ? auth.writeKey : digest(randomUUID());
}

/**
 * 创建 pending 收据文件；若已有 completed 且 inputDigest 一致则返回缓存结果。
 * 进程崩溃后 pending 收据不会自动重放。
 */
export function beginWrite(
    key: string,
    tool: string,
    input: unknown,
    auth: GovernanceAuthSource,
): { cached?: Record<string, unknown>; complete: (result: Record<string, unknown>) => void } {
    const directory = process.env["GOVERNANCE_WRITE_RECEIPTS_DIR"];
    if (!directory) {
        throw new Error("Persistent write receipts are not configured.");
    }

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
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
            throw error;
        }

        const receipt = JSON.parse(readFileSync(file, "utf8")) as {
            inputDigest: string;
            status: string;
            result?: Record<string, unknown>;
        };

        if (
            receipt.inputDigest !== inputDigest ||
            receipt.status !== "completed" ||
            !receipt.result
        ) {
            throw new Error(
                "Write is pending, uncertain, or conflicts with its receipt. Reconcile manually.",
            );
        }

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

    if (readdirSync(directory).length > 10000) {
        throw new Error("Receipt capacity reached; reconcile and archive before continuing.");
    }

    return {
        /** 原子替换为 completed 并 fsync。 */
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
