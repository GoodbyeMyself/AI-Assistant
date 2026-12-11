/** 私有附件桶读写，使用固定对象名和有界读取。 */
import {
    DeleteObjectsCommand,
    GetObjectCommand,
    HeadBucketCommand,
    PutObjectCommand,
    S3Client,
} from "@aws-sdk/client-s3";

export type AttachmentObjectName = "original" | "text.json" | "draft.json";

export interface AttachmentObjectConfiguration {
    endpoint: string;
    bucket: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
}

export class AttachmentObjectStorage {
    private readonly client: S3Client;

    constructor(private readonly config: AttachmentObjectConfiguration) {
        this.client = new S3Client({
            endpoint: config.endpoint,
            region: config.region,
            forcePathStyle: true,
            credentials: {
                accessKeyId: config.accessKeyId,
                secretAccessKey: config.secretAccessKey,
            },
        });
    }

    async initialize() {
        await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucket }), {
            abortSignal: AbortSignal.timeout(10000),
        });
    }

    close() {
        this.client.destroy();
    }

    async put(id: string, name: AttachmentObjectName, body: Uint8Array | string) {
        await this.client.send(
            new PutObjectCommand({
                Bucket: this.config.bucket,
                Key: `${id}/${name}`,
                Body: body,
            }),
            { abortSignal: AbortSignal.timeout(60000) },
        );
    }

    /** 按大小限制读取实际字节，缺失对象统一返回空。 */
    async read(id: string, name: AttachmentObjectName, limit: number): Promise<Buffer | undefined> {
        try {
            const object = await this.client.send(
                new GetObjectCommand({
                    Bucket: this.config.bucket,
                    Key: `${id}/${name}`,
                }),
                { abortSignal: AbortSignal.timeout(60000) },
            );
            const stream = object.Body;
            if (!stream || !("destroy" in stream)) throw new Error("Missing object body");
            try {
                const chunks: Buffer[] = [];
                let size = 0;
                for await (const chunk of stream) {
                    if (!(chunk instanceof Uint8Array)) throw new Error("Invalid object body");
                    size += chunk.byteLength;
                    if (size > limit) throw new Error("Attachment object exceeds its size limit");
                    chunks.push(Buffer.from(chunk));
                }
                return Buffer.concat(chunks, size);
            } finally {
                stream.destroy();
            }
        } catch (error) {
            if (error instanceof Error && error.name === "NoSuchKey") return undefined;
            throw error;
        }
    }

    /** 删除该附件的全部对象，保留服务端逐对象返回的错误供上层重试。 */
    async remove(id: string) {
        const names: AttachmentObjectName[] = ["original", "text.json", "draft.json"];
        const result = await this.client.send(
            new DeleteObjectsCommand({
                Bucket: this.config.bucket,
                Delete: { Objects: names.map((name) => ({ Key: `${id}/${name}` })), Quiet: true },
            }),
            { abortSignal: AbortSignal.timeout(30000) },
        );
        if (result.Errors?.length) throw new Error("Attachment object deletion failed");
    }
}
