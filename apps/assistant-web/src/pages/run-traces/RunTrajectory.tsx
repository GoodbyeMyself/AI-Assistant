/** Harness 风格轨迹工作区：三泳道、虚拟账本与联动检视器。 */
import { SearchInput } from "../../components/SearchInput.js";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
    ApartmentOutlined,
    ClockCircleOutlined,
    ToolOutlined,
    UnorderedListOutlined,
} from "@ant-design/icons";
import type { RunTraceDetail } from "@assistant/contracts";
import type { AssistantApiTransport } from "@assistant/assistant-transport";
import { TrajectoryInspector } from "./TrajectoryInspector.js";
import { TraceContentLoader } from "./trajectory-content.js";
import {
    filterTrajectory,
    formatDuration,
    kindLabels,
    payloadLabels,
    projectTrajectory,
    projectSessionTrajectory,
    timelineBars,
    trajectoryWindow,
    type TrajectoryRecord,
} from "./trajectory-model.js";
import "./trajectory.css";

export function RunTrajectory({
    detail,
    transport,
    loading,
    onMore,
    sessionDetails,
    historyComplete = true,
    hasMore = !!detail.nextCursor,
}: {
    detail: RunTraceDetail;
    transport: AssistantApiTransport;
    loading: boolean;
    onMore: () => void;
    sessionDetails?: readonly RunTraceDetail[];
    historyComplete?: boolean;
    hasMore?: boolean;
}) {
    const [, changed] = useState(0);
    const [selected, setSelected] = useState<string>();
    const [requestTab, setRequestTab] = useState("概述");
    const [query, setQuery] = useState("");
    const [duration, setDuration] = useState(false);
    const [turns, setTurns] = useState(true);
    const [calls, setCalls] = useState(true);
    const [children, setChildren] = useState(false);
    const [width, setWidth] = useState<number>();
    const [viewport, setViewport] = useState({ top: 0, height: 600 });
    const root = useRef<HTMLDivElement>(null);
    const scroll = useRef<HTMLDivElement>(null);
    const followTail = useRef(true);
    const owners = useRef(new Map<string, string>());
    owners.current = new Map(detail.spans.map((span) => [span.id, span.runId]));
    const scopeKey = sessionDetails ? "session:" + detail.run.sessionId : detail.run.id;
    const loader = useMemo(
        () =>
            new TraceContentLoader(
                (spanId, side) => {
                    const runId = owners.current.get(spanId);
                    if (!runId) return Promise.reject(new Error("Unknown trace span"));
                    return transport.getRunTraceContent(runId, spanId, side);
                },
                () => changed((value) => value + 1),
            ),
        [scopeKey, transport, detail.canReadContent],
    );

    useEffect(() => {
        loader.start();
        return () => loader.dispose();
    }, [loader]);
    useEffect(() => loader.reconcile(detail.spans), [loader, detail.spans]);
    const firstModel = (
        sessionDetails
            ? (sessionDetails.find((item) => item.spans.some((span) => span.kind === "model"))
                  ?.spans ?? [])
            : detail.spans
    )
        .filter((span) => span.kind === "model")
        .sort(
            (a, b) =>
                (a.sequence ?? Infinity) - (b.sequence ?? Infinity) ||
                a.startedAt.localeCompare(b.startedAt),
        )[0];
    useEffect(() => {
        // 首请求只提供初始系统与历史工具目录；用户/上下文从独立事件读取。
        if (detail.canReadContent && firstModel) void loader.read(firstModel, "input");
    }, [loader, detail.canReadContent, firstModel]);
    const records = useMemo(
        () =>
            sessionDetails
                ? projectSessionTrajectory(sessionDetails, loader.bodies, historyComplete)
                : projectTrajectory(detail, loader.bodies),
        [detail, loader, loader.bodies, sessionDetails, historyComplete],
    );
    const visible = useMemo(
        () => filterTrajectory(records, query, calls, children, turns),
        [records, query, calls, children, turns],
    );
    const bars = useMemo(
        () =>
            timelineBars(
                records.filter((row) => children || row.kind !== "subtool"),
                duration,
            ),
        [records, duration, children],
    );
    const recordById = useMemo(() => new Map(records.map((row) => [row.id, row])), [records]);
    const requestBase = selected?.startsWith("request:")
        ? recordById.get("span:" + selected.slice("request:".length))
        : undefined;
    const focused: TrajectoryRecord | undefined =
        requestBase && selected
            ? { ...requestBase, id: selected, kind: "request", title: "请求 #" + requestBase.step }
            : selected
              ? recordById.get(selected)
              : undefined;
    const span = detail.spans.find((item) => item.id === focused?.spanId);
    useEffect(() => {
        if (selected && !focused) setSelected(undefined);
    }, [selected, focused]);
    const isSelected = (row: TrajectoryRecord) =>
        selected === row.id || (row.kind === "assistant" && selected === "request:" + row.spanId);

    useEffect(() => {
        if (!detail.canReadContent || !span || !focused) return;
        void loader.read(span, "input");
        if (focused.snapshot) return;
        void loader.read(span, "output");
        if (focused.sourceModelId && focused.sourceModelId !== span.id) {
            const model = detail.spans.find((item) => item.id === focused.sourceModelId);
            if (model) void loader.read(model, "input");
        }
    }, [loader, detail.canReadContent, detail.spans, span, focused]);

    useEffect(() => {
        const element = scroll.current;
        if (!element) return;
        const update = () => setViewport({ top: element.scrollTop, height: element.clientHeight });
        update();
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, [loader]);

    /** 选择同一稳定记录 ID，并将对应行滚入虚拟窗口。 */
    const select = (row: TrajectoryRecord) => {
        setSelected(row.id);
        // 时间条和来源跳转可以指向已折叠或被搜索过滤的记录，先展开再定位。
        if (!visible.some((item) => item.id === row.id)) {
            setQuery("");
            setTurns(true);
            if (row.kind === "tool") setCalls(true);
            if (row.kind === "subtool") setChildren(true);
        }
    };
    useEffect(() => {
        const element = scroll.current;
        if (!element || selected || !followTail.current || query) return;
        element.scrollTop = Math.max(0, visible.length * 30 - element.clientHeight);
        setViewport({ top: element.scrollTop, height: element.clientHeight });
    }, [visible.length, selected, query]);
    useEffect(() => {
        if (!selected) return;
        const index = visible.findIndex((item) => item.id === selected);
        if (index >= 0 && scroll.current) {
            const top = index * 30;
            const element = scroll.current;
            if (top < element.scrollTop || top + 30 > element.scrollTop + element.clientHeight)
                element.scrollTop = Math.max(0, top - element.clientHeight / 3);
        }
    }, [selected, visible]);
    const window = trajectoryWindow(visible.length, viewport.top, viewport.height);
    useEffect(() => {
        if (!detail.canReadContent) return;
        // 仅为当前窗口形成真实行摘要；队列去重并限制四并发，不读取未加载分页。
        for (const row of visible.slice(window.start, window.end)) {
            const item = detail.spans.find((candidate) => candidate.id === row.spanId);
            if (!item) continue;
            void loader.read(item, "input");
            if (item.kind !== "input") void loader.read(item, "output");
        }
    }, [detail.canReadContent, detail.spans, loader, visible, window.start, window.end]);
    const style = { "--trajectory-detail-width": width ? width + "px" : "33%" } as CSSProperties;
    const selectedBusy =
        !!span &&
        (loader.pending.has(span.id + ":input") || loader.pending.has(span.id + ":output"));
    const selectedError = span
        ? (loader.errors[span.id + ":input"] ?? loader.errors[span.id + ":output"])
        : undefined;
    const retry = () => {
        if (!span || !detail.canReadContent) return;
        void loader.read(span, "input", true);
        void loader.read(span, "output", true);
        if (focused?.sourceModelId && focused.sourceModelId !== span.id) {
            const model = detail.spans.find((item) => item.id === focused.sourceModelId);
            if (model) void loader.read(model, "input", true);
        }
    };

    return (
        <div className="trajectory" ref={root} style={style}>
            <div className="trajectory-toolbar" role="toolbar" aria-label="轨迹控制">
                <button
                    type="button"
                    aria-pressed={duration}
                    title="在等宽顺序和真实耗时之间切换"
                    onClick={() => setDuration((value) => !value)}
                >
                    <ClockCircleOutlined aria-hidden="true" />
                    <span>时长</span>
                </button>
                <button
                    type="button"
                    aria-pressed={!turns}
                    title="折叠本轮执行记录"
                    onClick={() => setTurns((value) => !value)}
                >
                    <UnorderedListOutlined aria-hidden="true" />
                    <span>轮次</span>
                </button>
                <button
                    type="button"
                    aria-pressed={!calls}
                    title="折叠工具调用"
                    onClick={() => setCalls((value) => !value)}
                >
                    <ToolOutlined aria-hidden="true" />
                    <span>调用</span>
                </button>
                <button
                    type="button"
                    aria-pressed={children}
                    title="显示 chain 子调用"
                    onClick={() => setChildren((value) => !value)}
                >
                    <ApartmentOutlined aria-hidden="true" />
                    <span>子调用</span>
                </button>
                <SearchInput
                    className="trajectory-search"
                    value={query}
                    placeholder="搜索轨迹"
                    aria-label="搜索已读取轨迹"
                    title="只搜索已读取的记录与正文"
                    onSearch={(value) => setQuery(value)}
                    onChange={(event) => {
                        followTail.current = false;
                        setQuery(event.target.value);
                        if (scroll.current) scroll.current.scrollTop = 0;
                    }}
                />
            </div>
            <div
                className="trajectory-timeline"
                aria-label={duration ? "真实计时时间轴" : "等宽顺序时间轴"}
            >
                <div className="trajectory-lane-labels">
                    <span>输入</span>
                    <span>模型</span>
                    <span>工具</span>
                </div>
                <div className="trajectory-lanes">
                    {bars.map((bar) => {
                        const row = recordById.get(bar.id)!;
                        const item = detail.spans.find((span) => span.id === row.spanId);
                        const firstToken = item?.firstTokenAt ? Date.parse(item.firstTokenAt) : NaN;
                        const ratio =
                            row.duration &&
                            row.startedAt !== undefined &&
                            Number.isFinite(firstToken)
                                ? Math.max(
                                      0,
                                      Math.min(
                                          100,
                                          ((firstToken - row.startedAt) / row.duration) * 100,
                                      ),
                                  )
                                : undefined;
                        return (
                            <button
                                key={bar.id}
                                type="button"
                                className={
                                    "trajectory-bar kind-" +
                                    row.kind +
                                    (isSelected(row) ? " selected" : "")
                                }
                                style={{
                                    left: bar.left + "%",
                                    width: bar.width + "%",
                                    top: `calc(8px + ${bar.lane} * var(--trajectory-lane-height))`,
                                }}
                                title={
                                    kindLabels[row.kind] +
                                    " · " +
                                    row.title +
                                    " · " +
                                    formatDuration(row.duration)
                                }
                                aria-label={"定位" + row.title}
                                onClick={() => select(row)}
                            >
                                {row.kind === "assistant" &&
                                    !row.snapshot &&
                                    ratio !== undefined && (
                                        <span
                                            className="trajectory-decode"
                                            style={{
                                                left: ratio + "%",
                                                width: 100 - ratio + "%",
                                            }}
                                        />
                                    )}
                            </button>
                        );
                    })}
                </div>
            </div>
            <div className="trajectory-split">
                <div
                    className="trajectory-ledger"
                    ref={scroll}
                    tabIndex={0}
                    role="grid"
                    aria-label="运行轨迹记录"
                    aria-rowcount={visible.length}
                    aria-colcount={3}
                    onScroll={(event) => {
                        const element = event.currentTarget;
                        followTail.current =
                            element.scrollHeight - element.scrollTop - element.clientHeight <= 60;
                        setViewport({
                            top: event.currentTarget.scrollTop,
                            height: event.currentTarget.clientHeight,
                        });
                    }}
                    onKeyDown={(event) => {
                        if (event.key === "Escape") {
                            setSelected(undefined);
                            return;
                        }
                        if (
                            !["ArrowDown", "ArrowUp", "Enter"].includes(event.key) ||
                            !visible.length
                        )
                            return;
                        event.preventDefault();
                        const index = Math.max(
                            0,
                            visible.findIndex((row) => row.id === selected),
                        );
                        select(
                            visible[
                                Math.min(
                                    visible.length - 1,
                                    Math.max(
                                        0,
                                        index +
                                            (event.key === "ArrowDown"
                                                ? 1
                                                : event.key === "ArrowUp"
                                                  ? -1
                                                  : 0),
                                    ),
                                )
                            ]!,
                        );
                    }}
                >
                    <div style={{ height: window.before }} aria-hidden />
                    {visible.slice(window.start, window.end).map((row, offset) => {
                        const item = detail.spans.find((candidate) => candidate.id === row.spanId)!;
                        return (
                            <button
                                key={row.id}
                                type="button"
                                role="row"
                                aria-rowindex={window.start + offset + 1}
                                aria-selected={isSelected(row)}
                                className={
                                    "trajectory-row" +
                                    (isSelected(row) ? " selected" : "") +
                                    (row.beginsExecution ? " execution-start" : "") +
                                    (!row.snapshot && item.status === "failed" ? " failed" : "")
                                }
                                onClick={() => select(row)}
                            >
                                <span role="gridcell" className="trajectory-step">
                                    {row.beginsExecution && row.turnLabel
                                        ? row.turnLabel
                                        : row.snapshot
                                          ? ""
                                          : row.kind === "assistant"
                                            ? "第 " + row.step + " 步"
                                            : "·"}
                                </span>
                                <span role="gridcell" className="trajectory-kind-cell">
                                    <span className={"trajectory-kind kind-" + row.kind}>
                                        {kindLabels[row.kind]}
                                    </span>
                                </span>
                                <span
                                    role="gridcell"
                                    className="trajectory-row-content"
                                    style={{ paddingLeft: 9 + Math.min(row.depth, 4) * 5 }}
                                    title={row.preview || row.title}
                                >
                                    <span
                                        className={
                                            row.kind === "tool" || row.kind === "subtool"
                                                ? "trajectory-monospace"
                                                : ""
                                        }
                                    >
                                        {!row.snapshot && row.kind !== "assistant" && (
                                            <strong>{row.title} </strong>
                                        )}
                                        {row.kind === "system"
                                            ? row.title
                                            : row.preview ||
                                              (detail.canReadContent
                                                  ? payloadLabels[
                                                        item.output?.state ?? item.input.state
                                                    ]
                                                  : row.title)}
                                    </span>
                                    {!row.snapshot &&
                                        (row.kind === "tool" || row.kind === "subtool") && (
                                            <span className="trajectory-result">
                                                →{" "}
                                                {row.result ||
                                                    payloadLabels[item.output?.state ?? "disabled"]}
                                            </span>
                                        )}
                                </span>
                            </button>
                        );
                    })}
                    <div style={{ height: window.after }} aria-hidden />
                    {!visible.length && (
                        <p className="trajectory-empty">
                            {query ? "没有匹配的已读取记录" : "本次运行暂无轨迹记录"}
                        </p>
                    )}
                </div>
                {focused && span && (
                    <>
                        <div
                            className="trajectory-resize"
                            role="separator"
                            aria-label="调整详情宽度"
                            aria-orientation="vertical"
                            aria-valuenow={width ?? 500}
                            aria-valuemin={320}
                            aria-valuemax={720}
                            tabIndex={0}
                            onPointerDown={(event) =>
                                event.currentTarget.setPointerCapture(event.pointerId)
                            }
                            onPointerMove={(event) => {
                                if (
                                    event.currentTarget.hasPointerCapture(event.pointerId) &&
                                    root.current
                                )
                                    setWidth(
                                        Math.max(
                                            320,
                                            Math.min(
                                                720,
                                                root.current.getBoundingClientRect().right -
                                                    event.clientX,
                                            ),
                                        ),
                                    );
                            }}
                            onKeyDown={(event) => {
                                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                                    event.preventDefault();
                                    setWidth((value) =>
                                        Math.max(
                                            320,
                                            Math.min(
                                                720,
                                                (value ?? 500) +
                                                    (event.key === "ArrowLeft" ? 16 : -16),
                                            ),
                                        ),
                                    );
                                }
                            }}
                        />
                        <TrajectoryInspector
                            key={focused.id}
                            row={focused}
                            span={span}
                            spans={detail.spans}
                            bodies={loader.bodies}
                            canRead={detail.canReadContent}
                            loading={selectedBusy}
                            {...(selectedError ? { error: selectedError } : {})}
                            onClose={() => setSelected(undefined)}
                            onRetry={retry}
                            onRequest={(id, tab = "概述") => {
                                setRequestTab(tab);
                                setSelected("request:" + id);
                            }}
                            {...(focused.kind === "request" ? { initialTab: requestTab } : {})}
                            onSource={(id) => {
                                const row = records.find((item) => item.id === "span:" + id);
                                if (row) select(row);
                            }}
                        />
                    </>
                )}
            </div>

            {(hasMore ||
                (detail.canReadContent &&
                    firstModel &&
                    loader.errors[firstModel.id + ":input"])) && (
                <div className="trajectory-footer">
                    {hasMore && (
                        <button type="button" disabled={loading} onClick={onMore}>
                            {loading ? "加载中…" : "加载更多步骤"}
                        </button>
                    )}
                    {detail.canReadContent &&
                        firstModel &&
                        loader.errors[firstModel.id + ":input"] && (
                            <button
                                type="button"
                                onClick={() => void loader.read(firstModel, "input", true)}
                            >
                                重试输入快照
                            </button>
                        )}
                </div>
            )}
        </div>
    );
}
