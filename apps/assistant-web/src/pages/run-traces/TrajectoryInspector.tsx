/** 轨迹右侧检视器：按记录类型组织快照、历史 Schema、来源与真实计时。 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { RightOutlined, ToolOutlined } from "@ant-design/icons";
import { OperationFeedback, SafeContent } from "@assistant/assistant-ui";
import type { RunTraceSpan } from "@assistant/contracts";
import {
    formatDuration,
    assistantBlocks,
    assistantUsage,
    detailTabs,
    historicalSchema,
    kindLabels,
    object,
    payloadLabels,
    statusLabels,
    text,
    type TraceBodies,
    type TrajectoryRecord,
} from "./trajectory-model.js";

/** 可折叠 JSON 树仅生成 React 文本节点，不注入 HTML。 */
export function TraceJson({ value, depth = 0 }: { value: unknown; depth?: number }) {
    const [expanded, setExpanded] = useState(depth < 2);
    if (value === undefined) return <span className="trajectory-muted">未记录</span>;
    if (value === null || typeof value !== "object")
        return <span className={"trajectory-json-" + typeof value}>{JSON.stringify(value)}</span>;
    if (depth >= 8) return <span className="trajectory-muted">深层内容请查看原始快照</span>;
    const entries = Object.entries(value as Record<string, unknown>);
    return (
        <details
            className="trajectory-json-node"
            open={expanded}
            onToggle={(event) => setExpanded(event.currentTarget.open)}
        >
            <summary>
                {Array.isArray(value) ? "Array" : "Object"} <span>{entries.length} 项</span>
            </summary>
            {expanded && (
                <div>
                    {entries.slice(0, 200).map(([key, child]) => (
                        <div className="trajectory-json-entry" key={key}>
                            <span className="trajectory-json-key">{key}: </span>
                            <TraceJson value={child} depth={depth + 1} />
                        </div>
                    ))}
                    {entries.length > 200 && (
                        <details>
                            <summary>另有 {entries.length - 200} 项，展开完整 JSON</summary>
                            <pre className="trajectory-raw">{JSON.stringify(value, null, 2)}</pre>
                        </details>
                    )}
                </div>
            )}
        </details>
    );
}

/** 元数据字段不把空值替换为零，未知指标保持明确缺失。 */
function Fact({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="trajectory-fact">
            <dt>{label}</dt>
            <dd>{children}</dd>
        </div>
    );
}

/** 单个历史工具定义完整展示名称、说明和参数，不额外折叠整个 Schema。 */
function ToolSchema({ value }: { value: unknown }) {
    const tool = object(value);
    const fn = object(tool["function"] ?? value);
    return (
        <section className="trajectory-tool-definition">
            <strong>{typeof fn["name"] === "string" ? fn["name"] : "未记录名称"}</strong>
            {typeof fn["description"] === "string" && <SafeContent content={fn["description"]} />}
            <TraceJson value={fn["parameters"] ?? fn["inputSchema"]} />
        </section>
    );
}

/** 工具目录与调用链接共用细线图标，不依赖平台字体中的符号字形。 */
function ToolGlyph() {
    return <ToolOutlined className="trajectory-tool-glyph" aria-hidden="true" />;
}

/** 工具目录采用调用时快照原序，折叠项展示名称与描述。 */
function ToolCatalog({ tools }: { tools: readonly unknown[] }) {
    return (
        <div className="trajectory-tool-catalog">
            {!tools.length && <p className="trajectory-muted">本次请求没有工具</p>}
            {tools.map((value, index) => {
                const tool = object(value);
                const fn = object(tool["function"] ?? value);
                const name = typeof fn["name"] === "string" ? fn["name"] : "未记录名称";
                const description = typeof fn["description"] === "string" ? fn["description"] : "";
                return (
                    <details key={index}>
                        <summary>
                            <RightOutlined className="trajectory-tool-chevron" aria-hidden="true" />
                            <ToolOutlined className="trajectory-tool-icon" aria-hidden="true" />
                            <strong title={name}>{name}</strong>
                            <span title={description}>{description}</span>
                        </summary>
                        <div>
                            {description && <SafeContent content={description} />}
                            <TraceJson value={fn["parameters"] ?? fn["inputSchema"]} />
                        </div>
                    </details>
                );
            })}
        </div>
    );
}

/** 类型化详情只显示本对象事实；模型请求与助手消息不共享正文页签。 */
export function TrajectoryInspector({
    row,
    span,
    spans,
    bodies,
    canRead,
    loading,
    error,
    onClose,
    onRetry,
    onSource,
    onRequest,
    initialTab,
}: {
    row: TrajectoryRecord;
    span: RunTraceSpan;
    spans: RunTraceSpan[];
    bodies: TraceBodies;
    canRead: boolean;
    loading: boolean;
    error?: string;
    onClose: () => void;
    onRetry: () => void;
    onSource: (spanId: string) => void;
    onRequest: (spanId: string, tab?: "概述" | "计时") => void;
    initialTab?: string;
}) {
    const [tab, setTab] = useState(initialTab ?? "");
    const retryAction = useMemo(
        () => (
            <button className="trajectory-retry-action" type="button" onClick={onRetry}>
                重试
            </button>
        ),
        [onRetry],
    );
    useEffect(() => setTab(initialTab ?? ""), [row.id, initialTab]);
    const body = bodies[span.id];
    const input = body?.input;
    const output = body?.output;
    const tabs = detailTabs(row, canRead, body);
    const current = tabs.includes(tab) ? tab : (tabs[0] ?? "概述");
    const blocks = assistantBlocks(output);
    const messageUsage = assistantUsage(span.usage);
    const related = spans.filter((item) => item.runId === span.runId);
    const schema = historicalSchema(span, related, bodies);
    const inputRecord = row.kind === "user" || row.kind === "context";
    const isTool = row.kind === "tool" || row.kind === "subtool";
    const isRequest = row.kind === "request";
    const params = object(object(input)["parameters"]);
    const state = (side: "input" | "output") => payloadLabels[span[side]?.state ?? "disabled"];
    const first = span.firstTokenAt ? Date.parse(span.firstTokenAt) : NaN;
    const start = Date.parse(span.startedAt);
    const end = span.finishedAt ? Date.parse(span.finishedAt) : NaN;
    const ttft = Number.isFinite(first) && first >= start ? first - start : undefined;
    const decode =
        Number.isFinite(first) && Number.isFinite(end) && end >= first ? end - first : undefined;
    const throughput =
        decode !== undefined && decode > 0 && span.usage
            ? span.usage.outputTokens / (decode / 1000)
            : undefined;

    /** 工具调用导航只使用已记录 callId，不根据工具名跳往另一次调用。 */
    const openCall = (callId: string) => {
        const tool = related.find((item) => item.kind === "tool" && item.toolCallId === callId);
        if (tool) onSource(tool.id);
    };
    const timing = (
        <dl className="trajectory-facts">
            <Fact label="开始时间">
                {Number.isFinite(start)
                    ? new Date(start).toLocaleString("zh-CN", { hour12: false })
                    : "未记录"}
            </Fact>
            <Fact label="总时长">{formatDuration(row.duration)}</Fact>
            {span.kind === "model" && (
                <>
                    <Fact label="首 token 延迟">{formatDuration(ttft)}</Fact>
                    <Fact label="生成">{formatDuration(decode)}</Fact>
                    <Fact label="吞吐量">
                        {throughput === undefined ? "未报告" : throughput.toFixed(1) + " tok/s"}
                    </Fact>
                </>
            )}
            <Fact label="计时来源">服务端官方回调时间</Fact>
        </dl>
    );
    const usage = (
        <dl className="trajectory-facts">
            <Fact label="输入 Token">{span.usage?.inputTokens.toLocaleString() ?? "未报告"}</Fact>
            <Fact label="输出 Token">{span.usage?.outputTokens.toLocaleString() ?? "未报告"}</Fact>
            <Fact label="总 Token">{span.usage?.totalTokens.toLocaleString() ?? "未报告"}</Fact>
            <Fact label="缓存命中">
                {span.usage?.cachedInputTokens?.toLocaleString() ?? "未报告"}
            </Fact>
            <Fact label="思考 Token">
                {span.usage?.reasoningTokens?.toLocaleString() ?? "未报告"}
            </Fact>
        </dl>
    );
    const rendered = inputRecord ? (
        row.raw === undefined ? (
            <p className="trajectory-muted">{state("input")}</p>
        ) : (
            <SafeContent content={text(row.raw)} />
        )
    ) : (
        <div>
            {output === undefined && <p className="trajectory-muted">{state("output")}</p>}
            {blocks.some((block) => block.type === "thinking" || block.type === "reasoning") && (
                <section className="trajectory-thinking">
                    <details open>
                        <summary>思考</summary>
                        {blocks
                            .filter(
                                (block) => block.type === "thinking" || block.type === "reasoning",
                            )
                            .map((block, index) => (
                                <SafeContent key={index} content={text(block.content)} />
                            ))}
                    </details>
                </section>
            )}
            {blocks
                .filter((block) => block.type !== "thinking" && block.type !== "reasoning")
                .map((block, index) =>
                    block.type === "tool-call" ? (
                        <button
                            className="trajectory-call-link"
                            key={index}
                            type="button"
                            disabled={!block.callId}
                            onClick={() => {
                                if (block.callId) openCall(block.callId);
                            }}
                        >
                            <ToolGlyph /> {block.name ?? "工具调用"} {text(block.content)}
                        </button>
                    ) : (
                        <SafeContent key={index} content={text(block.content)} />
                    ),
                )}
        </div>
    );
    const rawBlocks = inputRecord
        ? row.raw === undefined
            ? []
            : [{ type: "text", content: row.raw }]
        : output === undefined
          ? []
          : blocks;
    const parent = isTool
        ? (() => {
              const seen = new Set<string>([span.id]);
              let id = span.parentId;
              while (id && !seen.has(id)) {
                  seen.add(id);
                  const ancestor = related.find((item) => item.id === id);
                  if (!ancestor) break;
                  if (ancestor.kind === "tool") return ancestor;
                  id = ancestor.parentId;
              }
              return undefined;
          })()
        : undefined;
    const toolPayload = (side: "input" | "output") =>
        body?.[side] === undefined ? (
            <p className="trajectory-muted">{state(side)}</p>
        ) : (
            <TraceJson value={body[side]} />
        );
    /** 概述只放有界预览，标题直接进入所属页签。 */
    const section = (label: string, content: ReactNode, target = label) => (
        <section className="trajectory-overview-section">
            <h4>
                <button
                    type="button"
                    className="trajectory-source-link"
                    onClick={() => setTab(target)}
                >
                    {label} ›
                </button>
            </h4>
            <div className="trajectory-summary-preview">{content}</div>
        </section>
    );
    return (
        <aside className="trajectory-inspector" aria-label="轨迹详情">
            <header>
                <span className={"trajectory-kind kind-" + row.kind}>{kindLabels[row.kind]}</span>
                <span>
                    {row.kind === "system"
                        ? row.title
                        : isRequest
                          ? (row.executionLabel ? row.executionLabel + " · " : "") +
                            "请求 #" +
                            row.step
                          : row.step
                            ? (row.executionLabel ?? "本次执行") + " · 第 " + row.step + " 步"
                            : (row.executionLabel ?? "本次执行") + " · 输入"}
                </span>
                <button
                    type="button"
                    className="trajectory-close"
                    aria-label="关闭详情"
                    onClick={onClose}
                >
                    ×
                </button>
            </header>
            <div className="trajectory-tabs" role="tablist" aria-label="详情分类">
                {tabs.map((name) => (
                    <button
                        key={name}
                        type="button"
                        role="tab"
                        aria-selected={current === name}
                        onClick={() => setTab(name)}
                    >
                        {name}
                    </button>
                ))}
            </div>
            <div className="trajectory-inspector-content">
                {loading && (
                    <p className="trajectory-muted" role="status">
                        读取已采集快照…
                    </p>
                )}
                <OperationFeedback content={error} action={retryAction} />
                {!canRead && (
                    <p className="trajectory-muted">
                        当前账号只能查看步骤元数据，正文需平台管理员权限。
                    </p>
                )}
                {current === "系统提示词" &&
                    (row.prompt ? (
                        row.prompt.system ? (
                            <SafeContent content={row.prompt.system} />
                        ) : (
                            <p className="trajectory-muted">本次请求没有系统提示词</p>
                        )
                    ) : (
                        <p className="trajectory-muted">{state("input")}</p>
                    ))}
                {current === "工具" && row.prompt && <ToolCatalog tools={row.prompt.tools} />}
                {current === "差异" && row.previousPrompt && row.prompt && (
                    <>
                        <section>
                            <h4>系统提示词</h4>
                            {row.previousPrompt.system === row.prompt.system ? (
                                <p className="trajectory-muted">未变化</p>
                            ) : (
                                <div className="trajectory-prompt-diff">
                                    <div>
                                        <h4>变更前</h4>
                                        <pre>{row.previousPrompt.system}</pre>
                                    </div>
                                    <div>
                                        <h4>变更后</h4>
                                        <pre>{row.prompt.system}</pre>
                                    </div>
                                </div>
                            )}
                        </section>
                        <section>
                            <h4>工具目录 · 变更前</h4>
                            {row.previousPrompt.catalogRecorded ? (
                                <ToolCatalog tools={row.previousPrompt.tools} />
                            ) : (
                                <p className="trajectory-muted">未记录工具目录</p>
                            )}
                        </section>
                        <section>
                            <h4>工具目录 · 变更后</h4>
                            {row.prompt.catalogRecorded ? (
                                <ToolCatalog tools={row.prompt.tools} />
                            ) : (
                                <p className="trajectory-muted">未记录工具目录</p>
                            )}
                        </section>
                    </>
                )}
                {current === "概述" && (
                    <>
                        <dl className="trajectory-facts">
                            {inputRecord && (
                                <Fact label="来源">
                                    <button
                                        type="button"
                                        className="trajectory-source-link"
                                        onClick={() => setTab("来源")}
                                    >
                                        {row.title} ›
                                    </button>
                                </Fact>
                            )}
                            {row.kind === "assistant" && (
                                <Fact label="来源">
                                    <button
                                        type="button"
                                        className="trajectory-source-link"
                                        onClick={() => onRequest(span.id)}
                                    >
                                        请求 #{row.step} ›
                                    </button>
                                </Fact>
                            )}
                            {isTool && (
                                <Fact label="层级">
                                    {row.sourceModelId && (
                                        <button
                                            type="button"
                                            className="trajectory-source-link"
                                            onClick={() => {
                                                if (row.sourceModelId) onSource(row.sourceModelId);
                                            }}
                                        >
                                            助手消息 ›
                                        </button>
                                    )}
                                    {parent && (
                                        <button
                                            type="button"
                                            className="trajectory-source-link"
                                            onClick={() => onSource(parent.id)}
                                        >
                                            父工具 ›
                                        </button>
                                    )}
                                    {!row.sourceModelId && !parent && "未记录关联"}
                                </Fact>
                            )}
                            {row.kind !== "system" && (
                                <Fact label="状态">
                                    {inputRecord ? "已完成" : statusLabels[span.status]}
                                </Fact>
                            )}
                            {inputRecord && (
                                <Fact label="时长">{formatDuration(row.duration)}</Fact>
                            )}
                            {row.kind === "assistant" && (
                                <>
                                    <Fact label="Token">
                                        {messageUsage.output === undefined
                                            ? "未报告"
                                            : messageUsage.output.toLocaleString() + " tok"}
                                    </Fact>
                                    {messageUsage.reasoning !== undefined && (
                                        <>
                                            <Fact label="思考">
                                                {messageUsage.reasoning.toLocaleString()} tok
                                            </Fact>
                                            <Fact label="正文">
                                                {messageUsage.content?.toLocaleString()} tok
                                            </Fact>
                                        </>
                                    )}
                                </>
                            )}
                            {!row.snapshot && span.errorCode && (
                                <Fact label="错误">
                                    {span.errorCode}
                                    {span.errorStatus ? " · HTTP " + span.errorStatus : ""}
                                </Fact>
                            )}
                            {isRequest && typeof params["model"] === "string" && (
                                <Fact label="模型">{params["model"]}</Fact>
                            )}
                        </dl>
                        {canRead && (
                            <>
                                {(inputRecord || row.kind === "assistant") &&
                                    section("预览", rendered)}
                                {isTool && (
                                    <>
                                        {input !== undefined &&
                                            section("参数", toolPayload("input"))}
                                        {output !== undefined &&
                                            section("结果", toolPayload("output"))}
                                        {section(
                                            "Schema",
                                            schema === undefined ? (
                                                <span className="trajectory-muted">
                                                    未采集调用时定义
                                                </span>
                                            ) : (
                                                <ToolSchema value={schema} />
                                            ),
                                        )}
                                        {section("计时", timing)}
                                    </>
                                )}
                                {row.kind === "assistant" && (
                                    <section className="trajectory-overview-section">
                                        <h4>
                                            <button
                                                type="button"
                                                className="trajectory-source-link"
                                                onClick={() => onRequest(span.id, "计时")}
                                            >
                                                请求计时 ›
                                            </button>
                                        </h4>
                                        {timing}
                                    </section>
                                )}
                                {isRequest && (
                                    <>
                                        {section("选项", <TraceJson value={params} />)}
                                        {section("用量", usage)}
                                        {section("计时", timing)}
                                    </>
                                )}
                            </>
                        )}
                    </>
                )}
                {current === "预览" && rendered}
                {current === "原始内容" &&
                    (rawBlocks.length ? (
                        rawBlocks.map((block, index) => (
                            <section className="trajectory-source-block" key={index}>
                                <h4>
                                    块 #{index + 1} {block.type}
                                </h4>
                                {block.type === "tool-call" ? (
                                    <TraceJson value={block.content} />
                                ) : (
                                    <pre className="trajectory-raw">{text(block.content)}</pre>
                                )}
                            </section>
                        ))
                    ) : (
                        <p className="trajectory-muted">
                            {state(inputRecord ? "input" : "output")}
                        </p>
                    ))}
                {current === "来源" && <TraceJson value={row.source} />}
                {current === "参数" && toolPayload("input")}
                {current === "结果" && (
                    <>
                        <h4>原始结果 · 已保护快照</h4>
                        {toolPayload("output")}
                        {output !== undefined && (
                            <section>
                                <h4>渲染结果</h4>
                                <SafeContent content={text(output)} />
                            </section>
                        )}
                    </>
                )}
                {current === "Schema" &&
                    (schema === undefined ? (
                        <p className="trajectory-muted">未采集调用时工具定义</p>
                    ) : (
                        <ToolSchema value={schema} />
                    ))}
                {current === "选项" && (
                    <>
                        <TraceJson value={params} />
                        <details className="trajectory-request-snapshot">
                            <summary>完整请求输入 / 输出快照</summary>
                            <TraceJson value={{ input, output }} />
                        </details>
                    </>
                )}
                {current === "用量" && usage}
                {current === "计时" && timing}
            </div>
        </aside>
    );
}
