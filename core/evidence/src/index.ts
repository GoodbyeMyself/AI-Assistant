/**
 * 平台 Evidence 契约：来源元数据、MCP 重查记录与对外安全投影的 Zod Schema。
 * 不含持久化、网络重查或鉴权；引用解析须由 Agent Server / MCP Runtime 按当前主体再次校验。
 */

import { z } from "zod";

/**
 * MCP Tool 执行产生的内部重查信息。
 * arguments 供服务端按当前批准重新调用 read 工具；schemaDigest / resultDigest 用于比对响应是否一致。
 */
export const mcpEvidenceQuerySchema = z.object({
    serverId: z.string().min(1).max(64),
    toolName: z.string().min(1).max(128),
    schemaDigest: z.string().regex(/^[a-f0-9]{64}$/),
    arguments: z.record(z.string(), z.unknown()),
    resultDigest: z.string().regex(/^[a-f0-9]{64}$/),
    sensitivePolicyVersion: z.string().min(1).max(100).optional(),
});

export type McpEvidenceQuery = z.infer<typeof mcpEvidenceQuerySchema>;

/**
 * 单次 Tool 或业务响应抽取的来源证据元数据。
 * referenceId 为 opaque 句柄，供 UI 与审计引用；完整重查参数仅在可选 query 中保留于内部记录。
 */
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

/** 持久化层存储的证据记录，绑定 owner、tenant、run 及可选业务对象。 */
export const evidenceRecordSchema = z.object({
    referenceId: z.string().min(1),
    ownerId: z.string().min(1),
    tenantId: z.string().min(1),
    runId: z.string().uuid(),
    objectId: z.string().min(1).optional(),
    evidence: evidenceSchema,
    createdAt: z.iso.datetime({ offset: true }),
});

/**
 * 面向模型与 UI 的安全投影结构。
 * execution 省略 query.arguments，避免将内部重查参数暴露给不可信消费方。
 */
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

/**
 * 将已鉴权加载的内部 EvidenceRecord 投影为 ResolvedEvidence。
 * 仅做字段选取与结构校验，不执行归属检查或 MCP 重查。
 */
export function resolveEvidence(record: EvidenceRecord): ResolvedEvidence {
    return resolvedEvidenceSchema.parse({
        referenceId: record.referenceId,
        source: record.evidence.source,
        collectedAt: record.evidence.collectedAt,
        dataScope: record.evidence.dataScope,
        methodology: record.evidence.methodology,

        // 存在 MCP 重查信息时映射为 execution，不包含 arguments（重查参数仍仅保存在内部 query）。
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
