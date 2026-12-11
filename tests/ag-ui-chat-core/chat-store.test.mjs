/** 验证chat存储的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";

import {
    initialAgUiProjectionState,
    projectAssistantEventToAgUi,
} from "../../packages/contracts/dist/index.js";
import {
    chatReducer,
    initialChatState,
} from "../../packages/assistant-ui/dist/chat/state/store.js";
import {
    restoreHistoryMessage,
    restoreHistoryMessages,
} from "../../packages/assistant-ui/dist/chat/state/history.js";
import { toolPresentation } from "../../packages/assistant-ui/src/execution/tool-presentation.ts";

const sessionId = "11111111-1111-4111-8111-111111111111";
const runId = "22222222-2222-4222-8222-222222222222";

test("history restores tool statuses without changing text or replaying actions", () => {
    const message = restoreHistoryMessage({
        id: "history",
        sessionId,
        runId,
        role: "assistant",
        content: "原回答",
        evidenceRefs: [],
        createdAt: "2026-10-21T00:00:00Z",
        runStatus: "failed",
        runDurationMs: 4000,
        executionRecorded: true,
        executionEvents: [
            assistantEvent(1, "tool.started", { toolCallId: "one", toolName: "approved_tool" }),
            assistantEvent(2, "tool.completed", { toolCallId: "one", toolName: "approved_tool" }),
            assistantEvent(3, "tool.started", { toolCallId: "two", toolName: "second_tool" }),
            assistantEvent(4, "message.delta", { delta: "must-not-duplicate" }),
        ],
    });
    assert.equal(message.content, "原回答");
    assert.equal(message.status, "error");
    assert.equal(message.executionSteps.find((s) => s.key === "tool:one").status, "success");
    assert.equal(message.executionSteps.find((s) => s.key === "tool:two").status, "loading");
    assert.deepEqual(
        message.executionSteps.map((step) => step.durationMs),
        [4000, 1000, undefined],
    );
    assert.deepEqual(message.approvals, []);
});

test("legacy and cancelled history do not invent successful tool calls", () => {
    const base = {
        id: "legacy",
        sessionId,
        runId,
        role: "assistant",
        content: "",
        evidenceRefs: [],
        createdAt: "2026-10-21T00:00:00Z",
    };
    assert.match(restoreHistoryMessage(base).executionSteps[0].detail, /无法判断/);
    const cancelled = restoreHistoryMessage({
        ...base,
        runStatus: "cancelled",
        executionEvents: [],
        executionRecorded: true,
    });
    assert.equal(cancelled.status, "abort");
    assert.equal(cancelled.executionSteps.length, 1);
    assert.equal(
        restoreHistoryMessage({ ...base, runStatus: "interrupted" }).executionSteps[0].status,
        "pending",
    );
});

/** 提供助手事件。 */
function assistantEvent(sequence, type, data = {}) {
    return {
        schemaVersion: "1",
        eventId: `chat-event-${sequence}`,
        sequence,
        sessionId,
        runId,
        timestamp: `2026-10-21T00:00:${String(sequence).padStart(2, "0")}.000Z`,
        type,
        data,
    };
}

/** 提供submitted状态。 */
function submittedState(content = "检查质量趋势") {
    return chatReducer(initialChatState, {
        type: "submit",
        runId,
        user: {
            id: "user-message",
            role: "user",
            content,
            status: "success",
            executionSteps: [],
            evidenceIds: [],
            views: [],
            approvals: [],
        },
        assistant: {
            id: "assistant-message",
            role: "assistant",
            content: "",
            status: "loading",
            executionSteps: [],
            evidenceIds: [],
            views: [],
            approvals: [],
        },
    });
}

/** 归并Source事件。 */
function reduceSourceEvents(sourceEvents) {
    let projectionState = initialAgUiProjectionState;
    let chatState = submittedState();
    for (const sourceEvent of sourceEvents) {
        const projected = projectAssistantEventToAgUi(sourceEvent, projectionState);
        projectionState = projected.state;
        for (const event of projected.events)
            chatState = chatReducer(chatState, { type: "event", event });
    }
    return chatState;
}

test("reduces AG-UI text, tools, subagents, evidence, views, and completion", () => {
    const state = reduceSourceEvents([
        assistantEvent(1, "run.started"),
        assistantEvent(2, "message.delta", { delta: "当前质量分为 96%。" }),
        assistantEvent(3, "tool.started", {
            toolCallId: "tool-1",
            toolName: "data_quality_get_trend",
        }),
        assistantEvent(4, "tool.completed", {
            toolCallId: "tool-1",
            toolName: "data_quality_get_trend",
            rawResult: { secret: "must-not-render" },
        }),
        assistantEvent(5, "subagent.started", { namespace: "quality-analyst" }),
        assistantEvent(6, "subagent.completed", { namespace: "quality-analyst" }),
        assistantEvent(7, "evidence.added", {
            referenceId: "evidence-1",
            sourceType: "business-api",
        }),
        assistantEvent(8, "view.created", {
            viewId: "33333333-3333-4333-8333-333333333333",
            viewType: "metric",
            schemaVersion: "1",
            title: "质量分",
            data: { label: "得分", value: 96, unit: "%" },
            evidenceIds: ["evidence-1"],
        }),
        assistantEvent(9, "run.completed"),
    ]);

    const assistant = state.messages.at(-1);
    assert.equal(assistant.content, "当前质量分为 96%。");
    assert.equal(assistant.status, "success");
    assert.deepEqual(assistant.evidenceIds, ["evidence-1"]);
    assert.equal(assistant.views.length, 1);
    assert.equal(
        assistant.executionSteps.find((step) => step.key === "tool:tool-1").status,
        "success",
    );
    assert.equal(
        assistant.executionSteps.find((step) => step.key === "subagent:quality-analyst").status,
        "success",
    );
    assert.equal(JSON.stringify(state).includes("must-not-render"), false);
    assert.equal(state.activeRunId, undefined);
    assert.deepEqual(
        assistant.executionSteps.map((step) => step.durationMs),
        [8000, 1000, 1000],
    );
});

test("failed tool duration requires a matching start and a non-negative time difference", () => {
    const tool = (toolCallId) => ({ toolCallId, toolName: "query_tool" });
    const state = reduceSourceEvents([
        assistantEvent(1, "run.started"),
        assistantEvent(2, "tool.started", tool("paired")),
        assistantEvent(3, "tool.failed", tool("paired")),
        assistantEvent(4, "tool.failed", tool("missing")),
        assistantEvent(5, "tool.started", tool("skew")),
        {
            ...assistantEvent(6, "tool.failed", tool("skew")),
            timestamp: "2026-10-21T00:00:04.000Z",
        },
    ]);

    assert.deepEqual(
        state.messages.at(-1).executionSteps.map((step) => step.durationMs),
        [undefined, 1000, undefined, undefined],
    );
});

test("deduplicates projected AG-UI events by the enterprise projection cursor", () => {
    const projected = projectAssistantEventToAgUi(
        assistantEvent(10, "message.delta", { delta: "只追加一次" }),
    );
    let state = submittedState();
    for (const event of projected.events) state = chatReducer(state, { type: "event", event });
    const progress = state.messages.at(-1).progressEventId;
    assert.equal(typeof progress, "string");
    const beforeReplay = state;
    for (const event of projected.events) state = chatReducer(state, { type: "event", event });

    assert.equal(state, beforeReplay);
    assert.equal(state.messages.at(-1).progressEventId, progress);
    const next = projectAssistantEventToAgUi(
        assistantEvent(11, "message.delta", { delta: "新进展" }),
    );
    for (const event of next.events) state = chatReducer(state, { type: "event", event });
    assert.notEqual(state.messages.at(-1).progressEventId, progress);
    assert.equal(state.messages.at(-1).content, "只追加一次新进展");
    assert.equal(state.seenEventIds.size, 4);
});

test("maps AG-UI cancellation and failure to terminal chat states", () => {
    const cancelled = reduceSourceEvents([assistantEvent(11, "run.cancelled")]);
    assert.equal(cancelled.messages.at(-1).status, "abort");
    assert.equal(cancelled.activeRunId, undefined);

    const failed = reduceSourceEvents([
        assistantEvent(12, "run.failed", { code: "UPSTREAM_TIMEOUT", message: "Timed out" }),
    ]);
    assert.equal(failed.messages.at(-1).status, "error");
    assert.equal(failed.messages.at(-1).content, "Agent 执行失败，请重试。");
    assert.equal(failed.messages.at(-1).executionSteps.at(-1).detail, "UPSTREAM_TIMEOUT");
    assert.equal(failed.activeRunId, undefined);
});

test("public business rejection survives the resumed-run failure fallback", () => {
    let state = reduceSourceEvents([
        assistantEvent(15, "run.failed", {
            code: "MCP_BUSINESS_REJECTED",
            message: "请先解除关联后再删除。",
        }),
    ]);
    state = chatReducer(state, { type: "failed", message: "Agent 恢复执行失败，请重试。" });
    assert.equal(state.messages.at(-1).content, "请先解除关联后再删除。");
    assert.equal(
        state.messages.at(-1).executionSteps.find((step) => step.key === "run").detail,
        "请先解除关联后再删除。",
    );
});

test("shows the renewal instruction when the business credential is rejected", () => {
    const message = "业务票证已失效或不可用。请更新票证后重试。";
    const state = reduceSourceEvents([
        assistantEvent(15, "run.failed", { code: "MCP_AUTH_REQUIRED", message }),
    ]);
    assert.equal(state.messages.at(-1).content, message);
    assert.equal(state.messages.at(-1).status, "error");
    assert.equal(state.messages.at(-1).executionSteps.find((step) => step.key === "run").detail, undefined);
});

test("configuration changes explain why an old approval cannot resume", () => {
    const message = "MCP 配置或可用工具已变化，请重新发起操作并确认。";
    let state = reduceSourceEvents([
        assistantEvent(16, "run.failed", { code: "MCP_CONFIGURATION_CHANGED", message }),
    ]);
    state = chatReducer(state, { type: "failed", message: "Agent 恢复执行失败，请重试。" });
    assert.equal(state.messages.at(-1).content, message);
    assert.equal(
        state.messages.at(-1).executionSteps.find((step) => step.key === "run").detail,
        message,
    );
});

test("renders a standard AG-UI interrupt and prepares the resumed run", () => {
    let state = reduceSourceEvents([
        assistantEvent(13, "message.delta", { delta: "发布前需要你的确认。" }),
        assistantEvent(14, "approval.required", {
            id: "approve-publish-orders",
            reason: "business_write",
            message: "确认发布订单质量报告吗？",
        }),
        assistantEvent(15, "run.interrupted", {
            interrupts: [
                {
                    id: "approve-publish-orders",
                    reason: "business_write",
                    message: "确认发布订单质量报告吗？",
                    toolCallId: "publish-call",
                },
            ],
        }),
    ]);

    assert.equal(state.activeRunId, undefined);
    assert.equal(state.messages.at(-1).approvals[0].status, "pending");
    assert.equal(state.messages.at(-1).approvals[0].runId, runId);
    assert.equal(state.messages.at(-1).approvals[0].toolCallId, "publish-call");
    assert.equal(state.messages.at(-1).executionSteps.at(-1).title, "等待你的确认");

    state = chatReducer(state, {
        type: "resume-bound",
        interruptId: "approve-publish-orders",
        interruptRunId: runId,
        decision: "approved",
        runId: "33333333-3333-4333-8333-333333333333",
        assistant: {
            id: "assistant-resumed",
            role: "assistant",
            content: "",
            status: "loading",
            executionSteps: [],
            evidenceIds: [],
            views: [],
            approvals: [],
        },
    });
    assert.equal(state.messages.at(-2).approvals[0].status, "approved");
    assert.equal(state.messages.at(-1).executionSteps[0].title, "正在继续执行");
    assert.equal(state.activeRunId, "33333333-3333-4333-8333-333333333333");
});

/** 提供恢复历史。 */
function resumeHistory(outcome = "tool.completed") {
    const base = {
        sessionId,
        role: "assistant",
        content: "",
        evidenceRefs: [],
        createdAt: "2026-10-31T10:00:00Z",
        executionRecorded: true,
    };
    const childId = "33333333-3333-4333-8333-333333333333";
    return [
        {
            ...base,
            id: "paused",
            runId,
            runStatus: "interrupted",
            executionEvents: [
                assistantEvent(1, "tool.started", {
                    toolCallId: "same-call",
                    toolName: "mcp_generic_remove",
                }),
            ],
        },
        {
            ...base,
            id: "resumed",
            runId: childId,
            resumedFromRunId: runId,
            runStatus: "completed",
            executionEvents: [
                {
                    ...assistantEvent(1, outcome, {
                        toolCallId: "same-call",
                        toolName: "mcp_generic_remove",
                    }),
                    runId: childId,
                },
            ],
        },
    ];
}

test("resumed completion keeps tool name without a start event and links the paused call", () => {
    for (const outcome of ["tool.completed", "tool.failed"]) {
        const messages = restoreHistoryMessages(resumeHistory(outcome));
        const before = messages[0].executionSteps.find((step) => step.key === "tool:same-call");
        const after = messages[1].executionSteps.find((step) => step.key === "tool:same-call");
        assert.equal(before.status, "loading"); // Original paused event was not rewritten.
        assert.equal(before.continuation.outcome, outcome === "tool.failed" ? "error" : "success");
        assert.match(toolPresentation(before, false).detail, /后续运行/);
        assert.doesNotMatch(toolPresentation(before, false).detail, /状态未确认/);
        assert.equal(toolPresentation(after, false).identifier, "mcp_generic_remove");
        assert.equal(messages[0].approvals.length, 0); // No historical approval replay.
    }
});

test("matching tool names or call IDs never link unrelated sessions or runs", () => {
    for (const change of [
        (items) => {
            delete items[1].resumedFromRunId;
        },
        (items) => {
            items[1].sessionId = "other-session";
        },
        (items) => {
            items[1].executionEvents[0].data.toolCallId = "other-call";
        },
        (items) => {
            items.push({ ...items[1], id: "branch", runId: "other-child", executionEvents: [] });
        },
    ]) {
        const items = resumeHistory();
        change(items);
        const before = restoreHistoryMessages(items)[0].executionSteps.find(
            (step) => step.key === "tool:same-call",
        );
        assert.equal(before.continuation, undefined);
    }
});

test("resume lineage can cross a form pause before the actual tool result", () => {
    const items = resumeHistory();
    const last = {
        ...items[1],
        id: "last",
        runId: "last-run",
        resumedFromRunId: items[1].runId,
        executionEvents: items[1].executionEvents.map((event) => ({ ...event, runId: "last-run" })),
    };
    items[1] = { ...items[1], executionEvents: [], runStatus: "interrupted" };
    items.push(last);
    const before = restoreHistoryMessages(items)[0].executionSteps.find(
        (step) => step.key === "tool:same-call",
    );
    assert.equal(before.continuation.runId, "last-run");
});

test("live resumed result updates the paused call and retains its own tool name", () => {
    const items = resumeHistory();
    const paused = restoreHistoryMessage(items[0]);
    paused.approvals = [
        {
            id: "approval",
            runId,
            toolCallId: "same-call",
            reason: "business_write",
            status: "pending",
        },
    ];
    let state = { ...initialChatState, messages: [paused] };
    state = chatReducer(state, {
        type: "resume-bound",
        interruptId: "approval",
        interruptRunId: runId,
        decision: "approved",
        runId: items[1].runId,
        assistant: {
            id: "live",
            role: "assistant",
            content: "",
            status: "loading",
            approvals: [],
            executionSteps: [],
            evidenceIds: [],
            views: [],
        },
    });
    const projected = projectAssistantEventToAgUi(
        items[1].executionEvents[0],
        initialAgUiProjectionState,
    );
    for (const event of projected.events) state = chatReducer(state, { type: "event", event });
    assert.equal(
        state.messages[0].executionSteps.find((step) => step.key === "tool:same-call").continuation
            .runId,
        items[1].runId,
    );
    assert.match(
        state.messages[1].executionSteps.find((step) => step.key === "tool:same-call").detail,
        /mcp_generic_remove/,
    );
});

test("attachment read events replay as attachment steps without exposing extra payload fields", () => {
    const sessionId = "0b39f2f5-34fe-4cf3-90fb-2ce3fe6ce45d";
    const runId = "5feaf2a0-2a5b-42aa-9d19-3c75603109d5";
    const attachmentId = "ef81b67b-0022-46ac-b309-6c6117265222";
    const timestamp = "2026-11-26T08:00:00.000Z";
    const source = {
        schemaVersion: "1",
        sessionId, runId, timestamp,
        eventId: "attachment-read",
        sequence: 1,
        type: "attachment.read",
        data: { attachmentId, name: "fixture.png", outcome: "ocr", text: "private content" },
    };
    const projection = projectAssistantEventToAgUi(source, initialAgUiProjectionState);
    assert.deepEqual(projection.events[0].value, { attachmentId, name: "fixture.png", outcome: "ocr" });
    const input = {
        id: "assistant-fixture", role: "assistant", sessionId, runId,
        content: "Answer", evidenceRefs: [], runStatus: "completed",
    };
    const historical = restoreHistoryMessage({ ...input, executionEvents: [source] });
    const live = chatReducer({ ...initialChatState, messages: [restoreHistoryMessage(input)] }, {
        type: "event", event: projection.events[0],
    }).messages[0];
    assert.deepEqual(live.executionSteps[1], historical.executionSteps[1]);
    assert.deepEqual(historical.executionSteps[1], {
        key: `attachment:${attachmentId}`, title: "fixture.png", status: "success", detail: "OCR 已完成",
    });
});

test("history restores automatic and manual compaction notices as distinct commentary", () => {
    for (const [kind, text] of [
        ["auto-compaction", "上下文已自动压缩"],
        ["manual-compaction", "上下文已手动压缩完毕"],
    ]) {
        const message = restoreHistoryMessage({
            id: kind,
            sessionId,
            runId,
            role: "assistant",
            content: text,
            evidenceRefs: [],
            createdAt: "2026-10-21T00:00:00Z",
            runStatus: "completed",
            executionEvents: [assistantEvent(1, "run.commentary", { kind, text })],
        });
        const notices = message.executionSteps.filter((step) =>
            step.key.startsWith(`commentary:${kind}:`),
        );
        assert.equal(notices.length, 1);
        assert.equal(notices[0].title, text);
    }
});

test("manual compaction immediately uses its own progress title before server events", () => {
    assert.equal(
        submittedState(" /compact ").messages.at(-1).executionSteps[0].title,
        "正在压缩上下文",
    );
    assert.equal(submittedState().messages.at(-1).executionSteps[0].title, "正在分析请求");
});
