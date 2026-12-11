/**
 * 跨 Run 恢复链上的执行步骤关联（UI 展示用 continuation 元数据）。
 * 仅依据同 session 内的 resumedFromRunId 与 step.key（toolCallId），
 * 不用工具名、正文或启发式「最后一条工具」推断。
 */

import type { ChatMessage, PublicExecutionStep } from "./types.js";

/**
 * 父 Run 中仍为 loading 的工具步骤，若在唯一子 Run 链上找到同名已完成步骤，
 * 则附加 continuation，供 ExecutionTimeline 说明结果在后续 Run 返回。
 */
export function linkExecutionContinuations(messages: readonly ChatMessage[]): ChatMessage[] {
    const runs = new Map<string, ChatMessage[]>();
    const children = new Map<string, Set<string>>();

    // 第一阶段：按 sessionId:runId 归档助手消息，并记录 resume 边 parent → child。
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
            // 已终态的步骤无需 continuation；非 tool:* 步骤不在此关联。
            if (
                !step.key.startsWith("tool:") ||
                step.status === "success" ||
                step.status === "error"
            )
                return step;

            let current = origin;
            const visited = new Set([origin]);

            // 沿唯一子 Run 链向下找同名 tool 步骤的 success/error 结果。
            while (visited.size <= runs.size) {
                const next = children.get(current);

                // 存在多个子 Run 时无法唯一确定延续目标，避免误选「看起来成功」的分支。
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
