import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { attachmentPolicySchema } from "@assistant/contracts";

export const attachmentConfigurationSchema = attachmentPolicySchema
  .extend({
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
export type AttachmentConfiguration = z.infer<typeof attachmentConfigurationSchema>;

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
  return attachmentConfigurationSchema.parse(raw);
}
