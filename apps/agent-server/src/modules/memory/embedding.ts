/** 部署级嵌入端点仅接收经过检测的限长文本。 */
import { createHash } from "node:crypto";
import { assertSensitiveInputSafe } from "@assistant/contracts";

export class MemoryEmbedding {
    readonly version: string;

    constructor(
        private readonly endpoint: URL,
        private readonly model: string,
        private readonly key?: string,
    ) {
        this.version = createHash("sha256")
            .update(JSON.stringify([endpoint.href, model]))
            .digest("hex");
    }

    async embed(text: string, signal?: AbortSignal): Promise<number[] | undefined> {
        try {
            assertSensitiveInputSafe(text);
            const timeout = AbortSignal.timeout(1500);
            const response = await fetch(this.endpoint, {
                method: "POST",
                redirect: "error",
                signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
                headers: {
                    "content-type": "application/json",
                    ...(this.key ? { authorization: `Bearer ${this.key}` } : {}),
                },
                body: JSON.stringify({ model: this.model, input: text }),
            });
            if (!response.ok) return;
            const { data } = (await response.json()) as { data?: Array<{ embedding?: unknown }> };
            const raw = data?.[0]?.embedding;
            if (!Array.isArray(raw)) return;
            const vector: unknown[] = raw;
            if (
                vector.length > 0 &&
                vector.length <= 4096 &&
                vector.every(
                    (value): value is number => typeof value === "number" && Number.isFinite(value),
                )
            )
                return vector;
        } catch {
            return;
        }
    }
}

export function configuredMemoryEmbedding(env: NodeJS.ProcessEnv): MemoryEmbedding | undefined {
    const endpoint = env["MEMORY_EMBEDDING_URL"];
    const model = env["MEMORY_EMBEDDING_MODEL"];
    if (!endpoint || !model) return;
    const url = new URL(endpoint);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash)
        throw new Error("Invalid memory embedding endpoint.");
    return new MemoryEmbedding(url, model, env["MEMORY_EMBEDDING_API_KEY"]);
}

export function cosine(left: number[], right: number[]): number {
    if (left.length !== right.length) return 0;
    let product = 0;
    let leftNorm = 0;
    let rightNorm = 0;
    for (const [index, value] of left.entries()) {
        const other = right[index] ?? 0;
        product += value * other;
        leftNorm += value * value;
        rightNorm += other * other;
    }
    return leftNorm && rightNorm ? product / Math.sqrt(leftNorm * rightNorm) : 0;
}
