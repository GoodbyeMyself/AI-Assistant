/** 将真实 Span 与已鉴权正文投影成轨迹记录，缺失事实不做推断补值。 */
import type { RunTraceDetail, RunTraceSpan } from "@assistant/contracts";

export type RecordKind =
    | "system"
    | "user"
    | "context"
    | "assistant"
    | "tool"
    | "subtool"
    | "request";
export interface PromptSnapshot {
    system: string;
    tools: unknown[];
    catalogRecorded: boolean;
}
export interface TraceBody {
    input?: unknown;
    output?: unknown;
}
export type TraceBodies = Record<string, TraceBody>;
export interface TrajectoryRecord {
    id: string;
    spanId: string;
    kind: RecordKind;
    title: string;
    preview: string;
    result: string;
    step: number;
    depth: number;
    snapshot: boolean;
    source?: unknown;
    raw?: unknown;
    startedAt?: number | undefined;
    duration?: number | undefined;
    sourceModelId?: string;
    prompt?: PromptSnapshot;
    previousPrompt?: PromptSnapshot;
    /** 会话聚合中的真实执行归属与展示边界，不改变服务端 Run 身份。 */
    executionLabel?: string;
    turnLabel?: string;
    beginsExecution?: boolean;
}
export const kindLabels: Record<RecordKind, string> = {
    system: "系统",
    user: "用户",
    context: "上下文",
    assistant: "助手",
    tool: "工具",
    subtool: "子调用",
    request: "请求",
};
export const statusLabels: Record<string, string> = {
    queued: "排队中",
    running: "运行中",
    interrupted: "已暂停",
    completed: "已完成",
    failed: "失败",
    cancelled: "已取消",
    unknown: "结果未知",
};
export const payloadLabels: Record<string, string> = {
    captured: "已采集，尚未读取",
    disabled: "未采集",
    blocked: "敏感检查阻断",
    oversized: "超过采集上限",
    expired: "已过保留期",
};

/** 只接受普通对象，不以任意字符串解释模型/工具的结构。 */
export function object(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

/** 文本预览不执行 HTML；非文本块保留明确类型。 */
export function text(value: unknown): string {
    if (typeof value === "string") return value;
    if (value === null || value === undefined) return "";
    if (Array.isArray(value))
        return value
            .map((item) => {
                const block = object(item);
                return typeof block["text"] === "string"
                    ? block["text"]
                    : typeof block["reasoning"] === "string"
                      ? block["reasoning"]
                      : typeof block["thinking"] === "string"
                        ? block["thinking"]
                        : typeof block["type"] === "string"
                          ? "[" + block["type"] + "]"
                          : text(item);
            })
            .join("\n");
    const item = object(value);
    if ("content" in item) return text(item["content"]);
    return JSON.stringify(value);
}

/** 返回第一条实际模型生成，不把模型参数或工具产物当作助手回复。 */
export function generation(value: unknown): Record<string, unknown> {
    const groups = object(value)["generations"];
    return object(Array.isArray(groups) && Array.isArray(groups[0]) ? groups[0][0] : undefined);
}

/** 供应商实际返回的思考文字，与最终回答分开呈现。 */
export function reasoning(value: unknown): string {
    const message = generation(value);
    const blocks = Array.isArray(message["content"]) ? message["content"] : [];
    return [
        typeof message["reasoning"] === "string" ? message["reasoning"] : "",
        ...blocks
            .filter((item) => {
                const type = object(item)["type"];
                return type === "reasoning" || type === "thinking";
            })
            .map((item) => {
                const block = object(item);
                const value = block["reasoning"] ?? block["thinking"] ?? block["text"];
                return typeof value === "string" ? value : "";
            }),
    ]
        .filter(Boolean)
        .join("\n");
}

/** 仅使用已记录的起止时间；运行中或非法时间不伪造时长。 */
export function timing(span: RunTraceSpan) {
    const start = Date.parse(span.startedAt);
    const end = span.finishedAt ? Date.parse(span.finishedAt) : NaN;
    return {
        startedAt: Number.isFinite(start) ? start : undefined,
        duration:
            Number.isFinite(start) && Number.isFinite(end) && end >= start
                ? end - start
                : undefined,
    };
}
export function formatDuration(value?: number): string {
    return value === undefined
        ? "未记录"
        : value < 1000
          ? value.toLocaleString("zh-CN") + " 毫秒"
          : (value / 1000).toFixed(2) + " 秒";
}

/** 只由已记录 callId 或真实父链关联模型，并发请求不按时间猜测来源。 */
export function sourceModel(
    span: RunTraceSpan,
    spans: readonly RunTraceSpan[],
    bodies: TraceBodies,
): RunTraceSpan | undefined {
    const models = spans
        .filter((item) => item.kind === "model")
        .sort((a, b) =>
            a.sequence !== undefined && b.sequence !== undefined
                ? a.sequence - b.sequence
                : a.startedAt.localeCompare(b.startedAt),
        );
    if (span.kind === "model") return span;
    if (span["toolCallId"]) {
        const matched = models.find((item) => {
            const calls = generation(bodies[item.id]?.output)["toolCalls"];
            return (
                Array.isArray(calls) &&
                calls.some((call) => object(call)["id"] === span["toolCallId"])
            );
        });
        if (matched) return matched;
    }
    const byId = new Map(spans.map((item) => [item.id, item]));
    let parent = span.parentId;
    const seen = new Set<string>();
    while (parent && !seen.has(parent)) {
        seen.add(parent);
        const ancestor = byId.get(parent);
        if (!ancestor) break;
        if (ancestor.kind === "model") return ancestor;
        parent = ancestor.parentId;
    }
    // 并发请求不能按时间猜父模型；未知关联保留未知，等待 callId 或真实父链。
    return undefined;
}

/** 调用时 Schema 只查历史模型输入，不请求当前 MCP 定义。 */
export function historicalSchema(
    span: RunTraceSpan,
    spans: readonly RunTraceSpan[],
    bodies: TraceBodies,
): unknown {
    const model = sourceModel(span, spans, bodies);
    const tools = model
        ? object(object(bodies[model.id]?.input)["parameters"])["tools"]
        : undefined;
    if (!Array.isArray(tools)) return undefined;
    const calls = model ? generation(bodies[model.id]?.output)["toolCalls"] : undefined;
    const call: unknown =
        Array.isArray(calls) && span.toolCallId
            ? calls.find((value) => object(value)["id"] === span.toolCallId)
            : undefined;
    const names = [span.name, span.toolName, object(call)["name"]];
    return tools.find((tool) => {
        const item = object(tool);
        const fn = object(item["function"]);
        const name = fn["name"] ?? item["name"];
        return typeof name === "string" && names.includes(name);
    });
}

/** 请求系统状态只读取已保护的历史输入，目录顺序保持供应商请求原序。 */
export function promptSnapshot(input: unknown): PromptSnapshot | undefined {
    if (input === undefined) return undefined;
    const request = object(input);
    const groups = request["messages"];
    const messages: unknown[] = Array.isArray(groups) && Array.isArray(groups[0]) ? groups[0] : [];
    const system = messages.find((item) => object(item)["role"] === "system");
    const params = object(request["parameters"]);
    return {
        system: text(object(system)["content"]),
        tools: Array.isArray(params["tools"]) ? params["tools"] : [],
        catalogRecorded: Object.hasOwn(params, "tools"),
    };
}

/** 助手正文与思考分开，原始块保持已采集的消息块顺序。 */
export function assistantBlocks(
    output: unknown,
): { type: string; content: unknown; callId?: string; name?: string }[] {
    const message = generation(output);
    const result: { type: string; content: unknown; callId?: string; name?: string }[] = [];
    if (typeof message["reasoning"] === "string" && message["reasoning"])
        result.push({ type: "thinking", content: message["reasoning"] });
    const body = message["content"] ?? message["text"];
    if (Array.isArray(body)) {
        for (const value of body as unknown[]) {
            const block = object(value);
            result.push({
                type: typeof block["type"] === "string" ? block["type"] : "unknown",
                content: block["text"] ?? block["reasoning"] ?? block["thinking"] ?? value,
            });
        }
    } else if (body !== undefined) result.push({ type: "text", content: body });
    const calls = message["toolCalls"];
    if (Array.isArray(calls))
        for (const value of calls as unknown[]) {
            const call = object(value);
            result.push({
                type: "tool-call",
                content: call["args"],
                ...(typeof call["id"] === "string" ? { callId: call["id"] } : {}),
                ...(typeof call["name"] === "string" ? { name: call["name"] } : {}),
            });
        }
    return result;
}

/** 根据真实记录类型生成页签，消息正文与模型请求使用独立检视模型。 */
export function detailTabs(row: TrajectoryRecord, canRead: boolean, body?: TraceBody): string[] {
    if (!canRead) return ["概述"];
    if (row.kind === "system")
        return [
            ...(row.previousPrompt ? ["差异"] : []),
            "系统提示词",
            ...(row.prompt?.catalogRecorded ? ["工具"] : []),
        ];
    if (row.kind === "request") return ["概述", "选项", "用量", "计时"];
    if (row.kind === "user" || row.kind === "context" || row.kind === "assistant")
        return ["概述", "预览", "原始内容", ...(row.source === undefined ? [] : ["来源"])];
    return [
        "概述",
        ...(body?.input === undefined ? [] : ["参数"]),
        ...(body?.output === undefined ? [] : ["结果"]),
        "Schema",
        "计时",
    ];
}

/** 助手消息只统计本步输出；输入和总用量归模型请求，正文数仅从已报告的思考细分推导。 */
export function assistantUsage(usage: RunTraceSpan["usage"]): {
    output?: number;
    reasoning?: number;
    content?: number;
} {
    if (!usage) return {};
    return {
        output: usage.outputTokens,
        ...(usage.reasoningTokens === undefined || usage.reasoningTokens > usage.outputTokens
            ? {}
            : {
                  reasoning: usage.reasoningTokens,
                  content: usage.outputTokens - usage.reasoningTokens,
              }),
    };
}

/** 本轮只消费真实 input/model/tool 事件，不重放模型请求携带的历史消息。 */
export function projectTrajectory(detail: RunTraceDetail, bodies: TraceBodies): TrajectoryRecord[] {
    const spans = [...detail.spans].sort(
        (a, b) =>
            (a.sequence !== undefined && b.sequence !== undefined
                ? a.sequence - b.sequence
                : a.startedAt.localeCompare(b.startedAt)) || a.id.localeCompare(b.id),
    );
    const models = spans.filter((span) => span.kind === "model");
    const tools = spans.filter((span) => span.kind === "tool");
    const byId = new Map(spans.map((span) => [span.id, span]));
    const steps = new Map(models.map((span, index) => [span.id, index + 1]));
    const byCall = new Map<string, RunTraceSpan>();
    const toolsByCall = new Map<string, RunTraceSpan>();
    for (const model of models)
        for (const block of assistantBlocks(bodies[model.id]?.output)) {
            if (block.callId && !byCall.has(block.callId)) byCall.set(block.callId, model);
        }
    for (const tool of tools)
        if (tool.toolCallId && !toolsByCall.has(tool.toolCallId))
            toolsByCall.set(tool.toolCallId, tool);
    const modelCache = new Map<string, RunTraceSpan | undefined>();
    const parentCache = new Map<string, RunTraceSpan | undefined>();
    /** 关联索引只建一次，避免虚拟列表前的投影反复全量扫描请求和调用。 */
    const modelFor = (span: RunTraceSpan): RunTraceSpan | undefined => {
        if (modelCache.has(span.id)) return modelCache.get(span.id);
        let result =
            span.kind === "model"
                ? span
                : span.toolCallId
                  ? byCall.get(span.toolCallId)
                  : undefined;
        let parent = span.parentId;
        const seen = new Set<string>([span.id]);
        while (!result && parent && !seen.has(parent)) {
            seen.add(parent);
            const ancestor = byId.get(parent);
            if (!ancestor) break;
            if (ancestor.kind === "model") result = ancestor;
            parent = ancestor.parentId;
        }
        modelCache.set(span.id, result);
        return result;
    };
    /** 父工具关系穿过内部 chain，但不把 chain 自身当作调用。 */
    const parentToolFor = (span: RunTraceSpan): RunTraceSpan | undefined => {
        if (parentCache.has(span.id)) return parentCache.get(span.id);
        let parent = span.parentId;
        let result: RunTraceSpan | undefined;
        const seen = new Set<string>([span.id]);
        while (parent && !seen.has(parent)) {
            seen.add(parent);
            const ancestor = byId.get(parent);
            if (!ancestor) break;
            if (ancestor.kind === "tool") {
                result = ancestor;
                break;
            }
            parent = ancestor.parentId;
        }
        parentCache.set(span.id, result);
        return result;
    };
    const childrenByTool = new Map<string, RunTraceSpan[]>();
    for (const tool of tools) {
        const parent = parentToolFor(tool);
        if (parent) {
            const children = childrenByTool.get(parent.id) ?? [];
            children.push(tool);
            childrenByTool.set(parent.id, children);
        }
    }
    const records: TrajectoryRecord[] = [];
    const emitted = new Set<string>();
    const inputTitles: Record<string, string> = {
        user: "用户",
        "server-background": "服务端背景",
        attachments: "附件上下文",
        "model-context": "模型注入上下文",
    };

    /** 只有真实 tool 祖先才形成子调用；普通内部 chain 不产生展示记录。 */
    const toolRecord = (span: RunTraceSpan): TrajectoryRecord => {
        let parent = parentToolFor(span);
        let depth = 0;
        const seen = new Set<string>([span.id]);
        while (parent && !seen.has(parent.id) && depth < 32) {
            seen.add(parent.id);
            depth++;
            parent = parentToolFor(parent);
        }
        const model = modelFor(span);
        const body = bodies[span.id];
        return {
            id: "span:" + span.id,
            spanId: span.id,
            kind: depth ? "subtool" : "tool",
            title: span.toolName ?? span.name,
            preview: text(body?.input),
            result: text(body?.output),
            step: model ? (steps.get(model.id) ?? 0) : 0,
            depth,
            snapshot: false,
            ...timing(span),
            ...(model ? { sourceModelId: model.id } : {}),
        };
    };
    const first = models[0];
    /** 同一助手步骤的真实子工具紧随父工具；跨子模型步骤仍保留其自身位置。 */
    const appendTool = (tool: RunTraceSpan, depth = 0): void => {
        if (emitted.has(tool.id)) return;
        emitted.add(tool.id);
        const row = toolRecord(tool);
        records.push(row);
        if (depth >= 32) return;
        for (const child of childrenByTool.get(tool.id) ?? []) {
            if (emitted.has(child.id)) continue;
            if (modelFor(child)?.id === row.sourceModelId) appendTool(child, depth + 1);
        }
    };
    if (first) {
        const prompt = promptSnapshot(bodies[first.id]?.input);
        records.push({
            id: "system:" + first.id,
            spanId: first.id,
            kind: "system",
            title: "初始系统提示词",
            preview: "初始系统提示词",
            result: "",
            step: 0,
            depth: 0,
            snapshot: true,
            ...timing(first),
            duration: 0,
            ...(prompt ? { prompt } : {}),
        });
    }
    for (const span of spans) {
        if (span.kind === "input") {
            const body = object(bodies[span.id]?.input);
            records.push({
                id: "input:" + span.id,
                spanId: span.id,
                kind: span.inputRole === "user" ? "user" : "context",
                title: inputTitles[span.name] ?? "上下文",
                preview: text(body["content"]),
                result: "",
                step: 0,
                depth: 0,
                snapshot: true,
                raw: body["content"],
                source: body["source"] ?? { kind: span.name },
                ...(span.parentId && steps.has(span.parentId)
                    ? { step: steps.get(span.parentId) ?? 0 }
                    : {}),
                ...timing(span),
            });
            continue;
        }
        if (span.kind === "chain") continue;
        if (span.kind === "model") {
            const step = steps.get(span.id) ?? 0;
            const prompt = promptSnapshot(bodies[span.id]?.input);
            const prior = models[step - 2];
            const previous = prior ? promptSnapshot(bodies[prior.id]?.input) : undefined;
            if (previous && prompt && JSON.stringify(previous) !== JSON.stringify(prompt)) {
                records.push({
                    id: "system:" + span.id,
                    spanId: span.id,
                    kind: "system",
                    title:
                        previous.system === prompt.system
                            ? "工具已更新"
                            : JSON.stringify(previous.tools) === JSON.stringify(prompt.tools)
                              ? "系统提示词已更新"
                              : "系统提示词和工具已更新",
                    preview: "",
                    result: "",
                    step,
                    depth: 0,
                    snapshot: true,
                    prompt,
                    previousPrompt: previous,
                    ...timing(span),
                    duration: 0,
                });
            }
            const blocks = assistantBlocks(bodies[span.id]?.output);
            const answer = blocks
                .filter((block) => ["text", "output_text"].includes(block.type))
                .map((block) => text(block.content))
                .join("\n");
            records.push({
                id: "span:" + span.id,
                spanId: span.id,
                kind: "assistant",
                title: "助手",
                preview:
                    answer ||
                    reasoning(bodies[span.id]?.output) ||
                    blocks
                        .filter((block) => block.type === "tool-call")
                        .map((block) => "调用 " + (block.name ?? "工具"))
                        .join("、"),
                result: "",
                step,
                depth: 0,
                snapshot: false,
                raw: blocks,
                sourceModelId: span.id,
                ...timing(span),
            });
            // 调用块顺序优先于并发工具完成顺序；结果始终合入同一 callId 的工具行。
            const calls = blocks.filter((block) => block.type === "tool-call");
            for (const call of calls) {
                if (!call.callId) continue;
                const tool = toolsByCall.get(call.callId);
                if (!tool || emitted.has(tool.id)) continue;
                appendTool(tool);
            }
            continue;
        }
        if (!emitted.has(span.id)) {
            const model = modelFor(span);
            // 有明确父模型时在助手之后排列；未配对调用保留自身事件位置。
            if (model && (model.sequence ?? 0) > (span.sequence ?? 0)) continue;
            appendTool(span);
        }
    }
    return records;
}

/** 会话按执行时间和恢复关系投影；分页片段不冒充绝对轮次，初始系统不重复。 */
export function projectSessionTrajectory(
    details: readonly RunTraceDetail[],
    bodies: TraceBodies,
    historyComplete: boolean,
): TrajectoryRecord[] {
    const ordered = [...details].sort(
        (a, b) =>
            a.run.createdAt.localeCompare(b.run.createdAt) || a.run.id.localeCompare(b.run.id),
    );
    const turns = new Map<string, number | undefined>();
    let turn = 0;
    let previous: PromptSnapshot | undefined;
    let systemSeen = false;
    const records: TrajectoryRecord[] = [];
    for (const [index, detail] of ordered.entries()) {
        const resumed = detail.run.resumedFromRunId;
        const number = resumed ? turns.get(resumed) : ++turn;
        turns.set(detail.run.id, number);
        const turnLabel =
            number === undefined
                ? "续接（前序未加载）"
                : (historyComplete ? "第 " : "片段第 ") + number + " 轮";
        const executionLabel = turnLabel + " · " + (resumed ? "恢复执行 " : "执行 ") + (index + 1);
        let started = false;
        for (const original of projectTrajectory(detail, bodies)) {
            let row = original;
            if (row.kind === "system") {
                const before = previous;
                previous = row.prompt;
                if (!systemSeen) {
                    systemSeen = true;
                    if (!historyComplete)
                        row = { ...row, title: "片段初始系统状态", preview: "片段初始系统状态" };
                } else if (
                    before &&
                    row.prompt &&
                    JSON.stringify(before) === JSON.stringify(row.prompt)
                )
                    continue;
                else
                    row = {
                        ...row,
                        title:
                            before && row.prompt
                                ? "系统提示词或工具已更新"
                                : "系统状态（快照待读取）",
                        ...(before && row.prompt ? { previousPrompt: before } : {}),
                    };
            }
            const beginsExecution = !started && row.kind !== "system";
            if (beginsExecution) started = true;
            records.push({ ...row, executionLabel, turnLabel, beginsExecution });
        }
    }
    return records;
}

/** 三泳道等宽/墙钟投影；未知耗时只画最小标记，不填入伪造计时。 */
export function timelineBars(records: readonly TrajectoryRecord[], duration: boolean) {
    // 不展开大数组作为函数参数，避免大量记录触发调用栈参数上限。
    const first = records.reduce((min, row) => Math.min(min, row.startedAt ?? Infinity), Infinity);
    const min = Number.isFinite(first) ? first : 0;
    const max = records.reduce(
        (end, row) => Math.max(end, (row.startedAt ?? min) + (row.duration ?? 0)),
        min + 1,
    );
    return records.map((row, index) => ({
        id: row.id,
        lane: row.snapshot ? 0 : row.kind === "assistant" ? 1 : 2,
        left: duration
            ? (((row.startedAt ?? min) - min) / (max - min)) * 100
            : (index / Math.max(1, records.length)) * 100,
        width: duration
            ? Math.max(0.16, ((row.duration ?? 0) / (max - min)) * 100)
            : 100 / Math.max(1, records.length),
    }));
}

/** 只搜索已读取数据；不触发后台正文遍历。 */
export function filterTrajectory(
    records: readonly TrajectoryRecord[],
    query: string,
    calls: boolean,
    children: boolean,
    turns: boolean,
) {
    const needle = query.trim().toLocaleLowerCase();
    return records.filter(
        (row) =>
            (turns || row.snapshot) &&
            (calls || (row.kind !== "tool" && row.kind !== "subtool") || row.snapshot) &&
            (children || row.kind !== "subtool") &&
            (!needle ||
                [
                    row.title,
                    row.preview,
                    row.result,
                    kindLabels[row.kind],
                    JSON.stringify(row["source"] ?? {}),
                ]
                    .join("\n")
                    .toLocaleLowerCase()
                    .includes(needle)),
    );
}

/** 固定 30px 行高，保留滚动占位；数量再多也只渲染可视窗口。 */
export function trajectoryWindow(count: number, scrollTop: number, height: number) {
    const start = Math.max(0, Math.floor(Math.max(0, scrollTop) / 30) - 12);
    const end = Math.min(
        count,
        Math.ceil((Math.max(0, scrollTop) + Math.max(30, height)) / 30) + 12,
    );
    return {
        start: Math.min(start, count),
        end,
        before: Math.min(start, count) * 30,
        after: Math.max(0, count - end) * 30,
    };
}
