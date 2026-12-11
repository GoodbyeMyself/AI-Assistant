/** 会话及单次执行的只读轨迹容器；独立于弹窗或聊天壳，自动刷新受控元数据。 */

import { FloatingNotice } from "@assistant/assistant-ui";
import { useEffect, useMemo, useState } from "react";
import { Button, Spin } from "antd";
import type { AssistantApiTransport } from "@assistant/assistant-transport";
import type { RunTraceDetail } from "@assistant/contracts";
import { RunTrajectory } from "./RunTrajectory.js";
import { TrajectoryFeed, type TrajectoryScope } from "./trajectory-feed.js";

export function TrajectoryScopeView({
    scope,
    transport,
    isAdmin,
    activeRunId,
    latestRunId,
}: {
    scope: TrajectoryScope;
    transport: AssistantApiTransport;
    isAdmin: boolean;
    activeRunId?: string | undefined;
    latestRunId?: string | undefined;
}) {
    const [, update] = useState(0);
    const feed = useMemo(
        () =>
            new TrajectoryFeed({ kind: scope.kind, id: scope.id }, transport, () =>
                update((value) => value + 1),
            ),
        [scope.kind, scope.id, transport],
    );
    useEffect(() => {
        feed.start();
        void feed.refresh();
        return () => feed.dispose();
    }, [feed]);
    useEffect(() => {
        void feed.refresh();
    }, [feed, activeRunId, latestRunId]);
    const running =
        !!activeRunId ||
        feed.details.some(
            (detail) => detail.run.status === "queued" || detail.run.status === "running",
        );
    useEffect(() => {
        const timer = globalThis.setInterval(
            () => void feed.refresh(),
            running ? 2000 : scope.kind === "session" ? 5000 : 30_000,
        );
        return () => globalThis.clearInterval(timer);
    }, [feed, running, scope.kind]);
    const latest = feed.details.at(-1);
    const combined = useMemo<RunTraceDetail | undefined>(
        () =>
            latest
                ? {
                      run: latest.run,
                      spans: feed.details.flatMap((detail) => detail.spans),
                      canReadContent:
                          isAdmin && feed.details.every((detail) => detail.canReadContent),
                  }
                : undefined,
        [feed, feed.details, latest, isAdmin],
    );
    return (
        <div className="trajectory-scope-view">
            {feed.error ? (
                <div className="trajectory-initial-state">
                    <FloatingNotice
                        className="trajectory-failure-notice"
                        type="error"
                        showIcon
                        title="无法加载轨迹"
                        description={feed.error}
                        action={
                            <Button
                                size="small"
                                loading={feed.busy}
                                onClick={() => void feed.refresh()}
                            >
                                重新加载
                            </Button>
                        }
                    />
                </div>
            ) : combined ? (
                <RunTrajectory
                    detail={combined}
                    transport={transport}
                    loading={feed.busy}
                    hasMore={feed.hasMoreSpans}
                    onMore={() => void feed.moreSpans()}
                    {...(scope.kind === "session"
                        ? { sessionDetails: feed.details, historyComplete: feed.historyComplete }
                        : {})}
                />
            ) : (
                <div
                    className="trajectory-initial-state"
                    role="status"
                    aria-busy={feed.busy}
                    aria-label={feed.busy ? "正在加载轨迹" : "暂无轨迹"}
                >
                    {feed.busy ? <Spin size="large" /> : "还没有已采集的轨迹。新执行会自动显示。"}
                </div>
            )}
            {scope.kind === "session" && !feed.error && feed.hasOlderExecutions && (
                <div className="trajectory-scope-footer">
                    {feed.hasOlderExecutions && (
                        <button
                            type="button"
                            disabled={feed.busy}
                            onClick={() => void feed.refresh(true)}
                        >
                            加载更早执行
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}
