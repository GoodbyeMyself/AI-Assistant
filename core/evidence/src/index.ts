/** 集中导出当前模块的公共 API。 */

import { z } from "zod";

export const mcpEvidenceQuerySchema = z.object({
    serverId: z.string().min(1).max(64),
    toolName: z.string().min(1).max(128),
    schemaDigest: z.string().regex(/^[a-f0-9]{64}$/),
    arguments: z.record(z.string(), z.unknown()),
    resultDigest: z.string().regex(/^[a-f0-9]{64}$/),
    sensitivePolicyVersion: z.string().min(1).max(100).optional(),
});
export type McpEvidenceQuery = z.infer<typeof mcpEvidenceQuerySchema>;

export const evidenceSchema = z.object({
    id: z.string().min(1),
    source: z.object({
        type: z.enum(["table", "dataset", "metric", "record", "task", "document", "service"]),
        id: z.string().min(1),
        title: z.string().min(1).optional(),
    }),
    collectedAt: z.iso.datetime({ offset: true }),
    referenceId: z.string().min(1),
    dataScope: z
        .object({
            from: z.iso.datetime({ offset: true }).optional(),
            to: z.iso.datetime({ offset: true }).optional(),
            filters: z.record(z.string(), z.unknown()).optional(),
        })
        .optional(),
    methodology: z.string().min(1).optional(),
    query: mcpEvidenceQuerySchema.optional(),
});

export type Evidence = z.infer<typeof evidenceSchema>;

export const evidenceRecordSchema = z.object({
    referenceId: z.string().min(1),
    ownerId: z.string().min(1),
    tenantId: z.string().min(1),
    runId: z.string().uuid(),
    objectId: z.string().min(1).optional(),
    evidence: evidenceSchema,
    createdAt: z.iso.datetime({ offset: true }),
});

export const resolvedEvidenceSchema = z.object({
    referenceId: z.string().min(1),
    source: evidenceSchema.shape.source,
    collectedAt: z.iso.datetime({ offset: true }),
    dataScope: evidenceSchema.shape.dataScope,
    methodology: z.string().min(1).optional(),
    execution: mcpEvidenceQuerySchema.omit({ arguments: true }).optional(),
});

export type EvidenceRecord = z.infer<typeof evidenceRecordSchema>;
export type ResolvedEvidence = z.infer<typeof resolvedEvidenceSchema>;

/** 解析证据。 */
export function resolveEvidence(record: EvidenceRecord): ResolvedEvidence {
    return resolvedEvidenceSchema.parse({
        referenceId: record.referenceId,
        source: record.evidence.source,
        collectedAt: record.evidence.collectedAt,
        dataScope: record.evidence.dataScope,
        methodology: record.evidence.methodology,
        ...(record.evidence.query === undefined
            ? {}
            : {
                  execution: {
                      serverId: record.evidence.query.serverId,
                      toolName: record.evidence.query.toolName,
                      schemaDigest: record.evidence.query.schemaDigest,
                      resultDigest: record.evidence.query.resultDigest,
                      ...(record.evidence.query.sensitivePolicyVersion === undefined
                          ? {}
                          : {
                                sensitivePolicyVersion:
                                    record.evidence.query.sensitivePolicyVersion,
                            }),
                  },
              }),
    });
}
