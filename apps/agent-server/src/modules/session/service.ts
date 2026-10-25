import type { ContextSnapshot, VerifiedPrincipal } from "@assistant/context";
import {
  createRunRequestSchema,
  createSessionRequestSchema,
  patchSessionRequestSchema,
  resumeRunRequestSchema,
} from "@assistant/contracts";

import type { ModelService } from "../model/model-service.js";
import type { ContextService } from "../context/context-service.js";
import { ServiceError } from "../../shared/errors.js";
import type { AgentRunner } from "./runner.js";
import type { AgentStore } from "./agent-store.js";
import type { McpEvidenceQuery } from "@assistant/evidence";
import { digestMcpResult } from "@assistant/mcp-client-runtime";

function parseOrThrow<T>(
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new ServiceError("INVALID_INPUT", "Request does not satisfy the API contract.", 400);
  return parsed.data;
}

export class AgentService {
  constructor(
    readonly store: AgentStore,
    private readonly contexts: ContextService,
    readonly runner: AgentRunner,
    readonly runtimeInfo: {
      readonly models: readonly Record<string, unknown>[];
      readonly mcpServers: readonly Record<string, unknown>[];
      readonly mcpTools: readonly Record<string, unknown>[];
      readonly platformExtensions: readonly Record<string, unknown>[];
    } = { models: [], mcpServers: [], mcpTools: [], platformExtensions: [] },
    private readonly readEvidence?: (
      query: McpEvidenceQuery,
      principal: VerifiedPrincipal,
    ) => Promise<Record<string, unknown>>,
    readonly models?: ModelService,
  ) {}

  async resolveEvidence(referenceId: string, principal: VerifiedPrincipal) {
    const evidence = await this.store.getEvidence(referenceId, principal);
    const { query } = await this.store.getEvidenceQuery(referenceId, principal);
    if (!query) return evidence;
    if (!this.readEvidence)
      throw new ServiceError("EVIDENCE_UNAVAILABLE", "Evidence cannot be reauthorized.", 403);
    let result: Record<string, unknown>;
    try {
      result = await this.readEvidence(query, principal);
    } catch {
      throw new ServiceError(
        "EVIDENCE_UNAVAILABLE",
        "Evidence is unavailable or access was denied.",
        403,
      );
    }
    if (digestMcpResult(result) !== query.resultDigest)
      throw new ServiceError("EVIDENCE_CHANGED", "Source data has changed; run a new query.", 409);
    // Recheck session ownership/deletion after the asynchronous business authorization.
    await this.store.getEvidence(referenceId, principal);
    return {
      ...evidence,
      verification: "matched" as const,
      verifiedAt: new Date().toISOString(),
      result,
    };
  }

  async createSnapshot(
    body: unknown,
    mode: "assistant" | "standalone",
    principal: VerifiedPrincipal,
  ): Promise<ContextSnapshot> {
    const snapshot = await this.contexts.create(body, mode, principal);
    await this.store.saveSnapshot(snapshot);
    return snapshot;
  }

  createSession(body: unknown, principal: VerifiedPrincipal) {
    const input = parseOrThrow(createSessionRequestSchema, body);
    const modelId =
      input.modelId ?? this.models?.list(principal).items.find((m) => m.isDefault)?.id;
    if (modelId) this.models?.select(modelId);
    return this.store.createSession(principal, input.mode, input.title, modelId);
  }

  patchSession(id: string, body: unknown, principal: VerifiedPrincipal) {
    const input = parseOrThrow(patchSessionRequestSchema, body);
    if (input.modelId) this.models?.select(input.modelId);
    return this.store.patchSession(id, principal, {
      ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.archived === undefined ? {} : { archived: input.archived }),
    });
  }

  async createRun(sessionId: string, body: unknown, principal: VerifiedPrincipal) {
    const input = parseOrThrow(createRunRequestSchema, body);
    const session = await this.store.requireSession(sessionId, principal);
    const binding = this.models
      ? {
          modelConfigVersion: this.models.version(session.modelId),
          expectedModelId: session.modelId ?? "",
        }
      : {};
    const result = await this.store.createRun({ principal, sessionId, ...input, ...binding });
    if (result.created) this.runner.start(result.run, principal);
    return result.run;
  }

  async resumeRun(runId: string, body: unknown, principal: VerifiedPrincipal) {
    const input = parseOrThrow(resumeRunRequestSchema, body);
    const previous = await this.store.requireRun(runId, principal);
    this.models?.modelForVersion(previous.modelConfigVersion);
    const result = await this.store.createResumeRun({
      principal,
      interruptedRunId: runId,
      response: input,
    });
    if (result.created) this.runner.resume(result.run, principal, input);
    return result.run;
  }
}
