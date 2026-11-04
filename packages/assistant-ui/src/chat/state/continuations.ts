/** 共享聊天状态与事件归并；本文件实现 continuations.ts。 */

import type { ChatMessage, PublicExecutionStep } from "./types.js";

/** Follow explicit same-session resume links and exact tool call IDs, never tool names or text. */
export function linkExecutionContinuations(messages: readonly ChatMessage[]): ChatMessage[] {
    const runs = new Map<string, ChatMessage[]>();
    const children = new Map<string, Set<string>>();
    for (const message of messages) {
        if (message.role !== "assistant" || !message.runId || !message.sessionId) continue;
        const key = `${message.sessionId}:${message.runId}`;
        const group = runs.get(key) ?? [];
        group.push(message);
        runs.set(key, group);
        if (message.resumedFromRunId) {
            const parent = `${message.sessionId}:${message.resumedFromRunId}`;
            const descendants = children.get(parent) ?? new Set<string>();
            descendants.add(key);
            children.set(parent, descendants);
        }
    }
    return messages.map((message) => {
        if (message.role !== "assistant" || !message.runId || !message.sessionId) return message;
        const origin = `${message.sessionId}:${message.runId}`;
        const steps = message.executionSteps.map((step): PublicExecutionStep => {
            if (
                !step.key.startsWith("tool:") ||
                step.status === "success" ||
                step.status === "error"
            )
                return step;
            let current = origin;
            const visited = new Set([origin]);
            while (visited.size <= runs.size) {
                const next = children.get(current);
                // Multiple branches are ambiguous; do not pick whichever result looks successful.
                if (!next || next.size !== 1) break;
                const child = [...next][0]!;
                if (visited.has(child)) break;
                visited.add(child);
                const entries = runs.get(child) ?? [];
                const result = entries
                    .flatMap((entry) => entry.executionSteps)
                    .find(
                        (entry) =>
                            entry.key === step.key &&
                            (entry.status === "success" || entry.status === "error"),
                    );
                if (result && entries[0]?.runId)
                    return {
                        ...step,
                        continuation: {
                            runId: entries[0].runId,
                            outcome: result.status === "error" ? "error" : "success",
                        },
                    };
                current = child;
            }
            return step;
        });
        return { ...message, executionSteps: steps };
    });
}
