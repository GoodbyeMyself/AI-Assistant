/** 附件上传、解析与私有存储。 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import type { AttachmentObjectConfiguration } from "./object-storage.js";
import { attachmentPolicySchema } from "@assistant/contracts";

export const attachmentConfigurationSchema = attachmentPolicySchema
    .extend({
        ocr: z
            .object({
                // Exact internal destinations only. Remote OCR requires a separate network/security design.
                endpoint: z.enum(["http://document-parser:8090", "http://127.0.0.1:8090"]),
            })
            .strict()
            .optional(),
        storageDirectory: z.string().min(1),
        processingTimeoutSeconds: z.number().int().min(1).max(120),
        maxExtractedCharacters: z.number().int().min(1000).max(200000),
        maxRunCharacters: z.number().int().min(1000).max(200000),
        maxPages: z.number().int().min(1).max(500),
        maxExpandedBytes: z.number().int().min(1048576).max(104857600),
        maxUserStorageMB: z.number().int().min(1).max(10000),
        maxSessionFiles: z.number().int().min(1).max(1000),
        maxUserFiles: z.number().int().min(1).max(1000),
        draftRetentionHours: z.number().int().min(1).max(168),
    })
    .strict();
export type AttachmentConfiguration = z.infer<typeof attachmentConfigurationSchema> & {
    objectStorage?: AttachmentObjectConfiguration;
};

/** 读取附件配置。 */
export function readAttachmentConfiguration(
    environment: NodeJS.ProcessEnv,
): AttachmentConfiguration {
    const path = environment["ATTACHMENTS_CONFIG_FILE"];
    const raw = path
        ? (JSON.parse(readFileSync(path, "utf8")) as unknown)
        : {
              maxFiles: 5,
              maxFileSizeMB: 10,
              maxTotalSizeMB: 30,
              allowedExtensions: ["txt", "md", "csv", "pdf", "docx"],
              storageDirectory: resolve(".data/attachments"),
              processingTimeoutSeconds: 30,
              maxExtractedCharacters: 100000,
              maxRunCharacters: 100000,
              maxPages: 100,
              maxExpandedBytes: 52428800,
              maxUserStorageMB: 200,
              maxSessionFiles: 50,
              maxUserFiles: 500,
              draftRetentionHours: 24,
          };
    const config = attachmentConfigurationSchema.parse(raw);
    if (
        config.allowedExtensions.some((extension) => ["png", "jpg", "jpeg"].includes(extension)) &&
        !config.ocr
    )
        throw new Error("Image attachments require configured OCR");
    if (config.ocr && !/^[\x21-\x7e]{32,}$/.test(environment["DOCUMENT_PARSER_TOKEN"] ?? ""))
        throw new Error("Configure DOCUMENT_PARSER_TOKEN before enabling OCR");
    const endpoint = environment["ATTACHMENTS_S3_ENDPOINT"];
    const bucket = environment["ATTACHMENTS_S3_BUCKET"];
    const accessKeyId = environment["ATTACHMENTS_S3_ACCESS_KEY"];
    const secretAccessKey = environment["ATTACHMENTS_S3_SECRET_KEY"];
    if (!endpoint && !bucket && !accessKeyId && !secretAccessKey) return config;
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey)
        throw new Error("Incomplete attachment object storage configuration");
    const url = new URL(endpoint);
    if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.pathname !== "/" ||
        url.search ||
        url.hash
    )
        throw new Error("Invalid attachment object storage endpoint");
    return {
        ...config,
        objectStorage: {
            endpoint: url.origin,
            bucket,
            accessKeyId,
            secretAccessKey,
            region: environment["ATTACHMENTS_S3_REGION"] || "us-east-1",
        },
    };
}
