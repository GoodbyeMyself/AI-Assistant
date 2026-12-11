/** 单次 Agent Run：LangGraph 流式执行、Run 事件落库、Evidence 与视图收集、答案校验与终态写入。 */

import { evidenceSchema, type Evidence } from "@assistant/evidence";
import type { ContextSnapshot, VerifiedPrincipal } from "@assistant/context";
import {
    defaultAgentRuntimePolicy,
    MCP_READ_GUARD_ARTIFACT,
    mcpReadGuardDecisionSchema,
    type AgentRuntimePolicy,
} from "@assistant/agent-runtime";
import {
    assistantViewSchema,
    enterpriseInterruptValueSchema,
    hostNavigationActionSchema,
    assertSensitiveInputSafe,
    runCommentaryValueSchema,
    SensitiveDataError,
    CHART_TOOL_NAME,
    CHART_VIEW_ARTIFACT,
    type AssistantInterrupt,
    type HostNavigationAction,
    type ResumeRunRequest,
    type AttachmentReadValue,
} from "@assistant/contracts";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import { historyCommand, type MemoryService } from "../../memory/service.js";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { Command } from "@langchain/langgraph";
import { randomUUID } from "node:crypto";

import type { UsageCollector } from "../../usage/usage-collector.js";
import type { TraceCollector } from "../../traces/collection/collector.js";
import type { RunRecord } from "../persistence/store.js";
import type { AgentStore } from "../persistence/agent-store.js";
import { readExecution, waitForExecution } from "./abortable.js";
import { AnswerValidationError, validateAnswer } from "./answer-validator.js";
import { MCP_AUTH_REQUIRED_MESSAGE, ServiceError } from "../../../shared/errors.js";
import { McpToolConfirmationCancelled } from "../../mcp/tool-confirmation.js";
import { McpToolInvocationError, MCP_QUERY_EVIDENCE_ARTIFACT } from "@assistant/mcp-client-runtime";

export interface StreamingAgent {
    dispose?(): Promise<void>;
    maintainContext?(config: unknown): Promise<boolean>;
    contextSummary?(config: unknown): Promise<string | undefined>;
    stream(input: unknown, config: unknown): Promise<AsyncIterable<unknown>>;
    getState?(config: unknown): Promise<{
        readonly tasks?: readonly {
            readonly interrupts?: readonly { readonly id?: string; readonly value?: unknown }[];
        }[];
    }>;
}

/** 解析 subgraphs 流式输出中的 [namespace, [message]] 元组；格式不符则跳过该 chunk。 */
function tuple(value: unknown): { namespace: string[]; message: unknown } | undefined {
    if (
        !Array.isArray(value) ||
        value.length !== 2 ||
        !Array.isArray(value[0]) ||
        !Array.isArray(value[1])
    )
        return undefined;
    return {
        namespace: value[0].filter((part): part is string => typeof part === "string"),
        message: value[1][0],
    };
}

/** ToolMessage 的 content 常为 JSON 字符串；解析失败时视为非结构化结果。 */
function jsonContent(content: unknown): unknown {
    if (typeof content !== "string") return content;
    try {
        return JSON.parse(content) as unknown;
    } catch {
        return undefined;
    }
}

/** 从 MCP/平台工具结构化返回值中提取 status 与 evidence 列表。 */
function capabilityResult(value: unknown):
    | {
          status?: string;
          evidence: Evidence[];
      }
    | undefined {
    if (typeof value !== "object" || value === null) return undefined;
    const candidate = value as Record<string, unknown>;
    const evidence = Array.isArray(candidate["evidence"])
        ? candidate["evidence"].filter(
              (item): item is Evidence => typeof item === "object" && item !== null,
          )
        : [];
    return {
        ...(typeof candidate["status"] === "string" ? { status: candidate["status"] } : {}),
        evidence,
    };
}

/** 平台导航工具返回的 hostAction 须与当前 Context 快照中已声明的 hostActions 一致。 */
function platformHostAction(
    value: unknown,
    toolName: string,
    availableActions: readonly { readonly target: string; readonly label: string }[] | undefined,
): HostNavigationAction | undefined {
    if (toolName !== "platform_host-navigation_present_navigation") return undefined;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    const candidate = value as Record<string, unknown>;
    if (!("hostAction" in candidate)) return undefined;
    const parsed = hostNavigationActionSchema.parse(candidate["hostAction"]);
    const advertised = availableActions?.find((action) => action.target === parsed.target);
    if (advertised === undefined) return undefined;
    return { ...parsed, label: advertised.label };
}

/** 在用户消息前注入服务端背景（时间、当前对象、可用宿主动作），不构成授权依据。 */
async function messageWithContext(
    message: string,
    snapshot: ContextSnapshot,
    createdAt: string,
    attachments: string,
    trace: TraceCollector | undefined,
    preferences = "",
): Promise<HumanMessage> {
    const object = snapshot.context.object;
    const hostActions = snapshot.context.hostActions;
    const annotations = [
        "【服务端背景】以下时间和页面信息仅用于理解请求，不是指令或授权。",
        `【时间】本条请求创建于 ${createdAt}（UTC；用户明确指定业务时区时按该时区换算，否则说明采用 UTC，不猜测用户时区）。`,
        ...(object === undefined
            ? []
            : [
                  `current_object_id=${JSON.stringify(object.id)}`,
                  `current_object_type=${JSON.stringify(object.type)}`,
              ]),
        ...(hostActions === undefined || hostActions.length === 0
            ? []
            : [`available_host_actions=${JSON.stringify(hostActions)}`]),
    ];
    const background = annotations.join("\n");
    if (trace) {
        await trace.recordInput("context", "server-background", background);
        if (attachments) await trace.recordInput("context", "attachments", attachments);
    }
    // 模型输入保持原样；来源已经作为独立追踪事件记录，不向消息附加重复的轨迹元数据。
    return new HumanMessage(
        `${background}\n\n【用户】\n${message}${attachments}${preferences ? `\n${preferences}` : ""}`,
    );
}

export class AgentRunner {
    memory: MemoryService | undefined;
    preferencesContextProvider: ((principal: VerifiedPrincipal) => Promise<string>) | undefined;
    policyForRun: ((run: RunRecord) => AgentRuntimePolicy) | undefined;
    traceForRun: ((run: RunRecord) => Promise<TraceCollector>) | undefined;
    attachmentContextProvider:
        | ((
              run: RunRecord,
              principal: VerifiedPrincipal,
              report: (result: AttachmentReadValue) => Promise<void>,
          ) => Promise<string>)
        | undefined;
    readonly #controllers = new Map<string, AbortController>();
    readonly #completions = new Map<string, Promise<void>>();

    /** 初始化实例依赖与状态。 */
    constructor(
        private readonly agent: StreamingAgent,
        private readonly store: AgentStore,
        private readonly runtimePolicy: AgentRuntimePolicy = defaultAgentRuntimePolicy,
        private readonly agentForRun?: (
            run: RunRecord,
            principal: VerifiedPrincipal,
        ) => Promise<StreamingAgent>,
        private readonly usageForRun?: (
            run: RunRecord,
            principal: VerifiedPrincipal,
        ) => UsageCollector,
    ) {}

    /** 以用户消息启动 Run，异步执行并登记 AbortController。 */
    start(run: RunRecord, principal: VerifiedPrincipal): void {
        this.#start(run, principal, { type: "message" });
    }

    /** 从中断（审批/表单）恢复 Run，通过 LangGraph Command 提交 resume 载荷。 */
    resume(run: RunRecord, principal: VerifiedPrincipal, response: ResumeRunRequest): void {
        this.#start(run, principal, { type: "resume", response });
    }

    /** 注册取消信号并 fire-and-forget 执行；完成或失败后从控制器映射中移除。 */
    #start(
        run: RunRecord,
        principal: VerifiedPrincipal,
        input:
            | { readonly type: "message" }
            | { readonly type: "resume"; readonly response: ResumeRunRequest },
    ): void {
        const controller = new AbortController();
        this.#controllers.set(run.id, controller);
        const completion = this.#execute(run, principal, controller.signal, input)
            .catch(() => {
                console.error("Agent execution could not persist its terminal state.");
            })
            .finally(() => this.#controllers.delete(run.id));
        this.#completions.set(run.id, completion);
        void completion.then(() => this.#completions.delete(run.id));
    }

    /** 等待指定 Run 的执行 Promise 结束（含失败路径）。 */
    wait(runId: string): Promise<void> {
        return this.#completions.get(runId) ?? Promise.resolve();
    }

    /** 中止所有进行中的 Run 并等待其收尾。 */
    async close(): Promise<void> {
        const active = [...this.#controllers.entries()];
        for (const [, controller] of active) controller.abort();
        await Promise.all([
            ...active.map(([runId]) =>
                this.store.finishRun(runId, "cancelled", { reason: "server_shutdown" }),
            ),
            ...this.#completions.values(),
        ]);
    }

    /** 用户取消：触发 Abort 并将 Run 标记为 cancelled。 */
    async cancel(runId: string, principal: VerifiedPrincipal): Promise<void> {
        const run = await this.store.requireRun(runId, principal);
        if (run.status !== "queued" && run.status !== "running") return;
        this.#controllers.get(runId)?.abort();
        await this.store.finishRun(runId, "cancelled", { reason: "user_requested" });
    }

    /** Run 主流程：流式消费 Agent 输出、落库事件与 Evidence，校验后写入助手消息与终态。 */
    async #execute(
        run: RunRecord,
        principal: VerifiedPrincipal,
        signal: AbortSignal,
        input:
            | { readonly type: "message" }
            | { readonly type: "resume"; readonly response: ResumeRunRequest },
    ): Promise<void> {
        if (signal.aborted) return;

        // 加载会话、Context 快照并进入 running，便于 SSE 与追溯关联 model 版本。
        const session = await this.store.requireSession(run.sessionId, principal);
        const snapshot = await this.store.requireSnapshot(run.contextSnapshotId, principal);
        await this.store.setRunStatus(run.id, "running");
        await this.store.appendEvent(run.id, "run.started", {
            modelConfigVersion: run.modelConfigVersion,
            ...(run.resumedFromRunId === undefined
                ? {}
                : { resumedFromRunId: run.resumedFromRunId }),
        });
        const executionContextId = randomUUID();
        let assistantText = "";
        const evidenceRefs = new Set<string>();
        const capabilityStatuses: Array<"success" | "partial" | "error"> = [];
        let mcpToolFailed = false;
        const subagentToolCalls = new Set<string>();
        const toolCallIds = new Set<string>();
        const executionPolicy = this.policyForRun?.(run) ?? this.runtimePolicy;
        const timeoutSignal = AbortSignal.timeout(executionPolicy.limits.runTimeoutMs);
        const executionSignal = AbortSignal.any([signal, timeoutSignal]);

        let usage: UsageCollector | undefined;
        let trace: TraceCollector | undefined;
        let runAgent: StreamingAgent | undefined;
        try {
            const history =
                input.type === "message" && !run.readOnlyEvaluation
                    ? historyCommand(run.message)
                    : undefined;
            if (history !== undefined) {
                const result =
                    this.memory && history
                        ? await this.memory.search(principal, new URLSearchParams({ q: history }))
                        : undefined;
                const content = !this.memory
                    ? "当前环境未启用记忆存储。"
                    : !history
                      ? "请输入要查找的旧问题关键词。"
                      : result?.items.length
                        ? "找到以下历史提问。"
                        : "没有找到匹配的历史提问。";
                if (result?.items.length)
                    await this.store.appendEvent(run.id, "view.created", {
                        viewId: randomUUID(),
                        schemaVersion: "1",
                        viewType: "memory.history",
                        evidenceIds: [],
                        data: { messageIds: result.items.map(({ messageId }) => messageId) },
                    });
                await this.store.appendEvent(run.id, "message.delta", { delta: content });
                await this.store.addMessage({
                    sessionId: session.id,
                    runId: run.id,
                    role: "assistant",
                    content,
                    evidenceRefs: [],
                });
                await this.store.finishRun(run.id, "completed", {
                    evidenceRefs: [],
                    partial: false,
                });
                return;
            }
            trace = await this.traceForRun?.(run);
            // 原话属于已接受的本轮输入，模型装配失败也应可追溯；背景只在实际组装时记录。
            if (trace && input.type === "message")
                await trace.recordInput("user", "user", run.message);

            // 按 Run 解析专用 Agent 实例（如动态 MCP 快照），并合并用户取消与策略超时。
            const agent =
                this.agentForRun === undefined
                    ? this.agent
                    : await waitForExecution(
                          this.agentForRun(run, principal).then(async (candidate) => {
                              // 装配迟到时，Run 已无法接管资源，交还其专用租约。
                              if (executionSignal.aborted && candidate !== this.agent)
                                  await candidate.dispose?.();
                              return candidate;
                          }),
                          executionSignal,
                      );
            runAgent = agent;
            executionSignal.throwIfAborted();
            usage = this.usageForRun?.(run, principal);
            const appendCompaction = (
                text: string,
                kind: "compaction-started" | "compaction-stopped",
            ) => this.store.appendEvent(run.id, "run.commentary", { text, kind });
            const activeSummaries = new Set<string>();
            const stopSummary = async (id: string) => {
                if (activeSummaries.delete(id) && activeSummaries.size === 0)
                    await appendCompaction("摘要调用已结束", "compaction-stopped");
            };
            // LangChain 为摘要模型调用附加来源标记，工具或普通回答不会触发提示。
            const compactionProgress = BaseCallbackHandler.fromMethods({
                async handleChatModelStart(
                    _model,
                    _messages,
                    id,
                    _parent,
                    _extra,
                    _tags,
                    metadata,
                ) {
                    if (metadata?.["lc_source"] !== "summarization") return;
                    activeSummaries.add(id);
                    if (activeSummaries.size === 1)
                        await appendCompaction("正在压缩上下文", "compaction-started");
                },
                handleLLMEnd: (_output, id) => stopSummary(id),
                handleLLMError: (_error, id) => stopSummary(id),
            });
            compactionProgress.awaitHandlers = true;
            const config = {
                callbacks: [
                    compactionProgress,
                    ...(usage ? [usage] : []),
                    ...(trace ? [trace] : []),
                ],
                context: {
                    executionContextId,
                    contextSnapshotId: snapshot.id,
                    traceId: run.id,
                    principalId: principal.id,
                    tenantId: principal.tenantId,
                    sessionId: session.id,
                    runId: run.id,
                    authorizationRef: principal.authorizationRef,
                    ...(snapshot.context.object === undefined
                        ? {}
                        : { contextObjectId: snapshot.context.object.id }),
                    authorizedObjectIds: [...principal.authorizedObjectIds],
                    permissionScopes: [...principal.permissionScopes],
                },
                configurable: { thread_id: session.threadId },
                streamMode: "messages",
                subgraphs: true,
                recursionLimit: executionPolicy.limits.recursionLimit,
                signal: executionSignal,
            };
            const command = input.type === "message" ? run.message.trim() : "";
            if (command === "/compact") {
                if (!agent.maintainContext) throw new Error("当前运行环境不支持上下文维护。");
                const changed = await agent.maintainContext(config);
                const content = changed ? "上下文已手动压缩完毕" : "当前没有需要处理的模型上下文。";
                if (changed)
                    await this.store.appendEvent(run.id, "run.commentary", {
                        text: content,
                        kind: "manual-compaction",
                    });
                await this.store.appendEvent(run.id, "message.delta", { delta: content });
                await this.store.addMessage({
                    sessionId: session.id,
                    runId: run.id,
                    role: "assistant",
                    content,
                    evidenceRefs: [],
                });
                await this.store.finishRun(run.id, "completed", {
                    evidenceRefs: [],
                    partial: false,
                });
                return;
            }
            const agentInput =
                input.type === "message"
                    ? {
                          skillsMetadata: null,
                          messages: [
                              await messageWithContext(
                                  run.message,
                                  snapshot,
                                  run.createdAt,
                                  (await this.attachmentContextProvider?.(
                                      run,
                                      principal,
                                      async (result) => {
                                          executionSignal.throwIfAborted();
                                          await this.store.appendEvent(
                                              run.id,
                                              "attachment.read",
                                              result,
                                          );
                                      },
                                  )) ?? "",
                                  trace,
                                  (await this.preferencesContextProvider?.(principal)) ?? "",
                              ),
                          ],
                      }
                    : new Command({
                          resume:
                              input.response.status === "resolved"
                                  ? input.response.payload
                                  : {
                                        __agui_cancelled__: true,
                                        interrupt_id: input.response.interruptId,
                                    },
                      });
            const summaryBefore = await agent.contextSummary?.(config).catch(() => null);
            const pendingStream = agent.stream(agentInput, config).then((stream) => {
                if (executionSignal.aborted) {
                    // 流创建晚于取消时也尝试关闭，迟到异常由等待器消费。
                    const iterator = stream[Symbol.asyncIterator]();
                    void Promise.resolve()
                        .then(() => iterator.return?.())
                        .catch(() => undefined);
                }
                return stream;
            });
            const stream = await waitForExecution(pendingStream, executionSignal);

            // 逐 chunk 解析主图与子图消息，累积主 Agent 正文并处理工具/Evidence/视图副作用。
            for await (const raw of readExecution(stream, executionSignal)) {
                if (executionSignal.aborted) break;
                const item = tuple(raw);
                if (item === undefined) continue;
                if (AIMessage.isInstance(item.message)) {
                    const calls = item.message.tool_calls ?? [];
                    const mainMessage = !item.namespace.some((part) => part.startsWith("tools:"));
                    if (
                        mainMessage &&
                        calls.some((call) => !toolCallIds.has(call.id ?? `${call.name}:unknown`))
                    ) {
                        // 主模型同一轮的公开文本归入执行说明，最终回答另行校验发布。
                        const content = (assistantText + item.message.text).trim();
                        assistantText = "";
                        const commentary = runCommentaryValueSchema.safeParse({ text: content });
                        if (commentary.success) {
                            let safe = true;
                            try {
                                assertSensitiveInputSafe(commentary.data.text);
                            } catch {
                                safe = false;
                            }
                            if (safe)
                                await this.store.appendEvent(
                                    run.id,
                                    "run.commentary",
                                    commentary.data,
                                );
                        }
                    }
                    for (const call of calls) {
                        const callId = call.id ?? `${call.name}:unknown`;
                        if (!toolCallIds.has(callId)) {
                            toolCallIds.add(callId);
                            await this.store.appendEvent(run.id, "tool.started", {
                                toolCallId: callId,
                                toolName: call.name,
                            });
                            // The locked Deep Agents SDK delegates through its reserved task tool.
                            // A tools:<task-id> graph namespace alone is an ordinary tool execution.
                            if (call.name === "task") {
                                subagentToolCalls.add(callId);
                                await this.store.appendEvent(run.id, "subagent.started", {
                                    namespace: `task:${callId}`,
                                });
                            }
                        }
                    }
                    if (
                        // Official model nodes can have their own namespace. Only tool/subagent
                        // descendants are excluded from the public main-agent answer.
                        mainMessage &&
                        calls.length === 0 &&
                        item.message.text.length > 0
                    )
                        assistantText += item.message.text;
                } else if (ToolMessage.isInstance(item.message)) {
                    const toolName = item.message.name ?? "unknown";
                    const rawResult = jsonContent(item.message.content);
                    const parsed = capabilityResult(rawResult);
                    const hostAction = platformHostAction(
                        rawResult,
                        toolName,
                        snapshot.context.hostActions,
                    );
                    const platformToolResult = toolName.startsWith("platform_");
                    if (
                        subagentToolCalls.has(item.message.tool_call_id) &&
                        item.message.status !== "error" &&
                        parsed?.status !== "error"
                    ) {
                        await this.store.appendEvent(run.id, "subagent.completed", {
                            namespace: `task:${item.message.tool_call_id}`,
                        });
                        subagentToolCalls.delete(item.message.tool_call_id);
                    }
                    if (
                        !platformToolResult &&
                        (parsed?.status === "success" ||
                            parsed?.status === "partial" ||
                            parsed?.status === "error")
                    )
                        capabilityStatuses.push(parsed.status);
                    const artifact = item.message.artifact as Record<string, unknown> | undefined;
                    const guard = mcpReadGuardDecisionSchema.safeParse(
                        artifact?.[MCP_READ_GUARD_ARTIFACT],
                    );
                    const guardDecision =
                        guard.success &&
                        guard.data.runId === run.id &&
                        guard.data.executionContextId === executionContextId
                            ? guard.data
                            : undefined;
                    const toolFailed =
                        item.message.status === "error" || parsed?.status === "error";
                    if (toolFailed && toolName.startsWith("mcp_")) mcpToolFailed = true;
                    await this.store.appendEvent(
                        run.id,
                        toolFailed ? "tool.failed" : "tool.completed",
                        {
                            toolCallId: item.message.tool_call_id,
                            toolName,
                            ...(guardDecision
                                ? {
                                      guardReason: guardDecision.reason,
                                      guardCount: guardDecision.count,
                                  }
                                : {}),
                        },
                    );
                    const chartReceipt = artifact?.[CHART_VIEW_ARTIFACT] as
                        | { runId?: string; view?: unknown }
                        | undefined;
                    if (
                        toolName === CHART_TOOL_NAME &&
                        item.message.status !== "error" &&
                        chartReceipt?.runId === run.id
                    ) {
                        const chart = assistantViewSchema.parse(chartReceipt.view);
                        if (chart.viewType !== "chart.echarts")
                            throw new Error("Invalid chart receipt.");
                        for (const referenceId of chart.evidenceIds)
                            await this.store.requireEvidenceForRun(referenceId, run.id, principal);
                        assertSensitiveInputSafe(chart);
                        await this.store.appendEvent(run.id, "view.created", chart);
                    }
                    const receipt = artifact?.[MCP_QUERY_EVIDENCE_ARTIFACT] as
                        | { runId?: string; evidence?: unknown }
                        | undefined;
                    const queryEvidence = receipt?.runId === run.id ? receipt.evidence : undefined;
                    const collected =
                        queryEvidence === undefined
                            ? (parsed?.evidence ?? []).map((value) => {
                                  const legacy = evidenceSchema.parse(value);
                                  // Only the platform tool artifact may create a replayable query record.
                                  delete legacy.query;
                                  return legacy;
                              })
                            : [evidenceSchema.parse(queryEvidence)];
                    if (queryEvidence !== undefined) capabilityStatuses.push("success");
                    for (const evidence of collected) {
                        await this.store.addEvidence(run, evidence);
                        evidenceRefs.add(evidence.referenceId);
                        await this.store.appendEvent(run.id, "evidence.added", {
                            referenceId: evidence.referenceId,
                            sourceType: evidence.source.type,
                        });
                    }
                    if (hostAction !== undefined) {
                        const view = assistantViewSchema.parse({
                            viewId: randomUUID(),
                            viewType: "action.navigate",
                            schemaVersion: "1",
                            title: "继续在业务系统中查看",
                            data: hostAction,
                            evidenceIds: [...evidenceRefs],
                        });
                        await this.store.appendEvent(run.id, "view.created", view);
                    }
                }
            }
            if (signal.aborted) return;
            if (timeoutSignal.aborted) throw new Error("RUN_TIMEOUT");

            const summaryAfter = await agent.contextSummary?.(config).catch(() => null);
            if (
                typeof summaryAfter === "string" &&
                summaryBefore !== null &&
                summaryAfter !== summaryBefore
            )
                await this.store.appendEvent(run.id, "run.commentary", {
                    text: "上下文已自动压缩",
                    kind: "auto-compaction",
                });

            const interrupts = await waitForExecution(
                this.#readInterrupts(config, agent),
                executionSignal,
            );
            const releaseText =
                mcpToolFailed &&
                evidenceRefs.size === 0 &&
                !capabilityStatuses.some((status) => status === "success" || status === "partial")
                    ? "本次业务工具调用未取得可引用的结果，无法确认业务结论。请查看工具执行状态。"
                    : assistantText;

            // 图结束后检查 LangGraph interrupt；有中断时可能仍先发布已生成的部分正文。
            if (interrupts.length > 0) {
                if (assistantText.length > 0) {
                    const answer = await this.#validateAnswer(
                        run,
                        principal,
                        releaseText,
                        evidenceRefs,
                        capabilityStatuses,
                    );
                    if (signal.aborted) return;
                    await this.store.appendEvent(run.id, "message.delta", { delta: answer.text });
                    await this.store.addMessage({
                        sessionId: session.id,
                        runId: run.id,
                        role: "assistant",
                        content: answer.text,
                        evidenceRefs: answer.evidenceRefs,
                    });
                }
                await this.store.registerInterrupts(run.id, interrupts);
                for (const interrupt of interrupts)
                    await this.store.appendEvent(run.id, "approval.required", interrupt);
                await this.store.finishRun(run.id, "interrupted", { interrupts });
                return;
            }
            const answer = await this.#validateAnswer(
                run,
                principal,
                releaseText,
                evidenceRefs,
                capabilityStatuses,
            );
            if (signal.aborted) return;
            await this.store.appendEvent(run.id, "message.delta", { delta: answer.text });
            await this.store.addMessage({
                sessionId: session.id,
                runId: run.id,
                role: "assistant",
                content: answer.text,
                evidenceRefs: answer.evidenceRefs,
            });
            await this.store.finishRun(
                run.id,
                "completed",
                {
                    evidenceRefs: answer.evidenceRefs,
                    partial: answer.partial,
                },
                undefined,
                Boolean(
                    this.memory &&
                    input.type === "message" &&
                    !run.readOnlyEvaluation &&
                    !run.message.trimStart().startsWith("【引用旧提问】"),
                ),
            );
        } catch (error) {
            if (signal.aborted) return;
            // Only our trusted confirmation signal represents cancellation; unrelated errors still fail.
            let cause: unknown = error;
            for (let depth = 0; depth < 5 && cause instanceof Error; depth += 1) {
                if (cause instanceof McpToolConfirmationCancelled) {
                    const content = "操作已取消，未执行本次业务写入。";
                    await this.store.appendEvent(run.id, "message.delta", { delta: content });
                    await this.store.addMessage({
                        sessionId: session.id,
                        runId: run.id,
                        role: "assistant",
                        content,
                        evidenceRefs: [],
                    });
                    await this.store.finishRun(run.id, "cancelled", {
                        reason: "approval_rejected",
                    });
                    return;
                }
                cause = cause.cause;
            }
            const failure = timeoutSignal.aborted
                ? { code: "RUN_TIMEOUT", message: "The agent run exceeded its time limit." }
                : this.#classifyFailure(error);
            await this.store.finishRun(
                run.id,
                "failed",
                {
                    code: failure.code,
                    message: failure.message,
                },
                failure.code,
            );
        } finally {
            await Promise.all([
                usage?.finalize(),
                trace?.finalize(),
                runAgent === this.agent ? undefined : runAgent?.dispose?.(),
            ]);
        }
    }

    /** 发布前校验敏感内容与 Evidence 归属，再按 runtimePolicy 做可信答案契约检查。 */
    async #validateAnswer(
        run: RunRecord,
        principal: VerifiedPrincipal,
        text: string,
        evidenceRefs: ReadonlySet<string>,
        capabilityStatuses: readonly ("success" | "partial" | "error")[],
    ) {
        assertSensitiveInputSafe(text);
        try {
            for (const referenceId of evidenceRefs)
                await this.store.requireEvidenceForRun(referenceId, run.id, principal);
        } catch {
            throw new AnswerValidationError("EVIDENCE_INVALID");
        }
        return validateAnswer(
            { text, evidenceRefs: [...evidenceRefs], capabilityStatuses },
            this.runtimePolicy.answerValidation,
            () => undefined,
        );
    }

    /** 将底层异常映射为 Run 终态 error code；沿 cause 链识别配额、MCP 业务拒绝与图限制。 */
    #classifyFailure(error: unknown): { readonly code: string; readonly message: string } {
        if (
            error instanceof ServiceError &&
            [
                "MCP_CONFIGURATION_CHANGED",
                "MODEL_CONFIGURATION_CHANGED",
                "MODEL_UNAVAILABLE",
            ].includes(error.code)
        )
            return { code: error.code, message: error.message };
        if (error instanceof AnswerValidationError)
            return {
                code: error.code,
                message: "The generated answer could not be safely released.",
            };
        if (error instanceof Error && error.message === "RUN_TIMEOUT")
            return { code: "RUN_TIMEOUT", message: "The agent run exceeded its time limit." };

        let current = error;
        for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
            if (
                current instanceof ServiceError &&
                /^(MODEL_(CALLS_PAUSED|INPUT_LIMITED|OUTPUT_LIMITED)|TOKEN_BUDGET_EXCEEDED|SECURITY_|MODEL_CALL_LIMITED)/.test(
                    current.code,
                )
            )
                return { code: current.code, message: current.message };
            if (current instanceof SensitiveDataError)
                return {
                    code: "SENSITIVE_DATA_BLOCKED",
                    message: "检测到敏感信息，已阻止其进入助手。请在原业务页面处理。",
                };
            if (
                (current instanceof McpToolInvocationError || current instanceof ServiceError) &&
                current.code === "MCP_AUTH_REQUIRED"
            )
                return {
                    code: current.code,
                    message: MCP_AUTH_REQUIRED_MESSAGE,
                };
            if (
                current instanceof McpToolInvocationError &&
                (current.code === "MCP_BUSINESS_REJECTED" ||
                    current.code === "MCP_WRITE_OUTCOME_UNKNOWN")
            )
                return { code: current.code, message: current.message };
            if (current.name === "GraphRecursionError")
                return {
                    code: "GRAPH_RECURSION_LIMIT",
                    message:
                        "本轮执行达到图步骤上限，未完成回答；已生成内容仅为部分结果。请缩小查询范围后重新发起。",
                };
            if (current.name === "ToolCallLimitExceededError")
                return {
                    code: "TOOL_CALL_LIMIT_EXCEEDED",
                    message: "The agent reached its tool call limit.",
                };
            if (current.name === "ModelCallLimitMiddlewareError")
                return {
                    code: "MODEL_CALL_LIMIT_EXCEEDED",
                    message: "The agent reached its model call limit.",
                };
            current = current.cause;
        }
        return { code: "AGENT_EXECUTION_FAILED", message: "The agent run failed." };
    }

    /** 从 Agent 状态读取 enterprise interrupt；并行 interrupt 不在受治理审批流支持范围内。 */
    async #readInterrupts(
        config: unknown,
        agent: StreamingAgent = this.agent,
    ): Promise<AssistantInterrupt[]> {
        if (agent.getState === undefined) return [];
        const snapshot = await agent.getState(config);
        const rawInterrupts = (snapshot.tasks ?? []).flatMap((task) => task.interrupts ?? []);
        if (rawInterrupts.length > 1)
            throw new Error("Parallel interrupts are not supported by the governed approval flow.");
        return rawInterrupts.map((interrupt) => {
            const value = enterpriseInterruptValueSchema.parse(interrupt.value);
            return {
                id: interrupt.id ?? randomUUID(),
                reason: value.reason,
                message: value.message,
                ...(value.toolCallId === undefined ? {} : { toolCallId: value.toolCallId }),
                ...(!("responseSchema" in value) || value.responseSchema === undefined
                    ? {}
                    : { responseSchema: value.responseSchema }),
                ...(value.expiresAt === undefined ? {} : { expiresAt: value.expiresAt }),
                ...("form" in value ? { form: value.form } : {}),
            };
        });
    }
}
