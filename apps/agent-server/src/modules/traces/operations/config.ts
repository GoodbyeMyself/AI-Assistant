/** 运行追踪、归档与审计；本文件实现 config.ts。 */

import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import type { TraceKeyring } from "../security/payload.js";

export const operationsConfigSchema = z
    .object({
        archiveRoot: z.string().min(1),
        archiveRetentionDays: z.number().int().min(1).max(3650).default(365),
        evaluationMs: z.number().int().min(10000).max(300000).default(30000),
        failureMinCalls: z.number().int().min(1).max(1000).default(5),
        failureRate: z.number().min(0.01).max(1).default(0.3),
        slowModelMs: z.number().int().min(100).max(3600000).default(10000),
        slowToolMs: z.number().int().min(100).max(3600000).default(5000),
    })
    .strict();
export type TraceOperationsConfig = z.infer<typeof operationsConfigSchema>;

/** 读取操作配置。 */
export function readOperationsConfig(env: NodeJS.ProcessEnv): TraceOperationsConfig {
    const raw = env["RUN_TRACE_OPERATIONS"];
    if (raw && Buffer.byteLength(raw) > 8192)
        throw new Error("Trace operations configuration too large.");
    return operationsConfigSchema.parse(
        raw ? JSON.parse(raw) : { archiveRoot: resolve(".data/trace-archives") },
    );
}

/** 读取追踪Keyring。 */
export function readTraceKeyring(env: NodeJS.ProcessEnv): string | TraceKeyring | undefined {
    const file = env["RUN_TRACE_KEYRING_FILE"];
    if (!file) return env["RUN_TRACE_ENCRYPTION_KEY"]?.trim() || undefined;
    try {
        const stat = lstatSync(file);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16384)
            throw new Error("Invalid trace keyring file.");
        return z
            .object({
                activeKeyId: z.string().regex(/^[\w-]{1,64}$/),
                keys: z.record(
                    z.string().regex(/^[\w-]{1,64}$/),
                    z.string().regex(/^[a-fA-F0-9]{64}$/),
                ),
            })
            .strict()
            .parse(JSON.parse(readFileSync(file, "utf8")));
    } catch {
        throw new Error("Trace keyring file could not be loaded or validated.");
    }
}
