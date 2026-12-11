/** 运行追踪、归档与审计。 */

import { mkdir, realpath, lstat, open, rename, unlink, readFile } from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { StoredTracePayload, EncryptedTracePayload } from "../security/payload.js";

const envelopeSchema = z
    .object({
        state: z.literal("captured"),
        policyVersion: z.string().max(100),
        keyId: z.string().regex(/^[\w-]{1,64}$/),
        digest: z.string().regex(/^[a-f0-9]{64}$/),
        bytes: z
            .number()
            .int()
            .min(0)
            .max(16 * 1024 * 1024),
        encrypted: z.string().max(24 * 1024 * 1024),
    })
    .strict();
export class TraceArchiveStore {
    readonly root: string;

    /** 初始化实例依赖与状态。 */
    constructor(root: string) {
        this.root = resolve(root);
    }

    /** 初始化依赖与当前状态。 */
    async initialize(): Promise<void> {
        await mkdir(this.root, { recursive: true, mode: 0o700 });
        // Windows short names and long names may resolve to the same directory.
        // String inequality with realpath is not evidence of a link: inspect each
        // component instead, including ancestors that could redirect the root.
        for (let directory = this.root; ; directory = dirname(directory)) {
            const stat = await lstat(directory);
            if (!stat.isDirectory() || stat.isSymbolicLink())
                throw new Error("Archive root cannot be a symbolic link.");
            if (dirname(directory) === directory) break;
        }
        await realpath(this.root);
    }

    /** 归档文件绝对路径（id 必须为 UUID）。 */
    private path(id: string): string {
        z.string().uuid().parse(id);
        return join(this.root, `${id}.json`);
    }

    /** 读取当前状态。 */
    async read(
        id: string,
    ): Promise<{ envelope: EncryptedTracePayload; fileHash: string } | undefined> {
        const path = this.path(id);
        let stat;
        try {
            stat = await lstat(path);
        } catch (error) {
            if (error instanceof Error && "code" in error && error.code === "ENOENT")
                return undefined;
            throw error;
        }
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 24 * 1024 * 1024)
            throw new Error("Invalid archive file.");
        const buffer = await readFile(path);
        return {
            envelope: envelopeSchema.parse(JSON.parse(buffer.toString("utf8"))),
            fileHash: createHash("sha256").update(buffer).digest("hex"),
        };
    }

    /** 写入当前状态。 */
    async write(id: string, envelope: StoredTracePayload): Promise<string> {
        envelopeSchema.parse(envelope);
        const bytes = Buffer.from(JSON.stringify(envelope));
        const target = this.path(id),
            temporary = join(this.root, `.${id}.${randomUUID()}.tmp`);
        const handle = await open(temporary, "wx", 0o600);
        try {
            try {
                await handle.writeFile(bytes);
                await handle.sync();
            } finally {
                await handle.close();
            }
            await rename(temporary, target);
            if (process.platform !== "win32") {
                const directory = await open(this.root, "r");
                try {
                    await directory.sync();
                } finally {
                    await directory.close();
                }
            }
        } catch (error) {
            await unlink(temporary).catch(() => undefined);
            throw error;
        }
        return createHash("sha256").update(bytes).digest("hex");
    }

    /** 移除当前状态。 */
    async remove(id: string): Promise<void> {
        if (await this.exists(id)) await unlink(this.path(id));
    }

    /** 归档文件是否存在且为普通文件（非 symlink）。 */
    async exists(id: string): Promise<boolean> {
        let stat;
        try {
            stat = await lstat(this.path(id));
        } catch (error) {
            if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
            throw error;
        }
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Invalid archive path.");
        return true;
    }
}
