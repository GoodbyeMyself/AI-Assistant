/** 管理端用户反馈列表。 */

import { OperationFeedback } from "@assistant/assistant-ui";
import type { AssistantApiTransport, RunFeedbackReview } from "@assistant/assistant-transport";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { Link, useSearchParams } from "react-router-dom";
import { Alert, Button, Select, Space, Table, Tabs } from "antd";
import { useEffect, useState } from "react";
import { ListPagination } from "../../components/ListPagination.js";
import { RefreshButton } from "../../components/RefreshButton.js";
import "./run-traces.css";
import { RunEvaluationPanel } from "./RunEvaluationPanel.js";
import { EvaluationSetsPanel } from "./EvaluationSetsPanel.js";

/** 从反馈或轨迹打开当前租户的评测用例。 */
export function RunFeedbackPage({ transport }: { transport: AssistantApiTransport }) {
    const [params, setParams] = useSearchParams();
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    const tab = params.get("tab") ?? "feedback";
    const caseId = params.get("caseId") ?? undefined;
    const runId = params.get("runId");
    const setId = params.get("setId") ?? undefined;
    const setVersion = params.get("version");
    const select = (id?: string) => setParams(id ? { tab: "cases", caseId: id } : { tab: "cases" });
    const create = async (source: string) => {
        setError(undefined);
        setBusy(true);
        try {
            const result = await transport.writeEvaluation({ action: "create", runId: source });
            if ("id" in result) select(result.id);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "创建评测用例失败。");
        } finally {
            setBusy(false);
        }
    };
    return (
        <PageContainer header={{ title: "反馈与评测" }}>
            <ProCard id="main-content">
                <Tabs
                    activeKey={tab}
                    onChange={(key) => setParams({ tab: key })}
                    items={[
                        { key: "feedback", label: "用户反馈" },
                        { key: "cases", label: "评测用例" },
                        { key: "sets", label: "用例集" },
                        { key: "records", label: "评测记录" },
                    ]}
                />
                {error && (
                    <Alert
                        type="error"
                        message={error}
                        closable
                        onClose={() => setError(undefined)}
                    />
                )}
                {tab === "feedback" ? (
                    <FeedbackList
                        transport={transport}
                        onCreate={(id) => void create(id)}
                        busy={busy}
                    />
                ) : tab === "sets" ? (
                    <EvaluationSetsPanel
                        transport={transport}
                        id={setId}
                        version={setVersion === null ? undefined : Number(setVersion)}
                        onSelect={(id, version) => {
                            const next = new URLSearchParams({ tab: "sets" });
                            if (id) next.set("setId", id);
                            if (version !== undefined) next.set("version", String(version));
                            setParams(next);
                        }}
                    />
                ) : (
                    <>
                        {tab === "cases" && runId && (
                            <Button
                                type="primary"
                                loading={busy}
                                onClick={() => void create(runId)}
                            >
                                从此 Run 创建评测用例
                            </Button>
                        )}
                        <RunEvaluationPanel
                            key={tab + (caseId ?? "")}
                            transport={transport}
                            caseId={caseId}
                            records={tab === "records"}
                            onSelect={select}
                        />
                    </>
                )}
            </ProCard>
        </PageContainer>
    );
}

/** 管理员筛选所有租户的用户反馈并打开对应运行轨迹。 */
function FeedbackList({
    transport,
    onCreate,
    busy,
}: {
    transport: AssistantApiTransport;
    onCreate: (id: string) => void;
    busy: boolean;
}) {
    const [rating, setRating] = useState<RunFeedbackReview["rating"]>();
    const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
    const [items, setItems] = useState<RunFeedbackReview[]>([]);
    const [nextCursor, setNextCursor] = useState<string | null>(null);
    const [total, setTotal] = useState<number>();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string>();
    const [revision, setRevision] = useState(0);
    const cursor = cursors.at(-1);

    useEffect(() => {
        let active = true;
        setLoading(true);
        setError(undefined);
        setItems([]);
        setNextCursor(null);
        setTotal(undefined);
        void transport
            .listRunFeedback(rating, cursor)
            .then((result) => {
                if (!active) return;
                setItems(result.items);
                setNextCursor(result.nextCursor);
                setTotal(result.total);
            })
            .catch((reason: unknown) => {
                if (active)
                    setError(reason instanceof Error ? reason.message : "无法读取 Run 反馈。");
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [cursor, rating, revision, transport]);

    return (
        <>
            <OperationFeedback content={error} />
            <Space wrap className="run-traces-toolbar">
                <Select
                    aria-label="筛选反馈评分"
                    placeholder="全部评分"
                    style={{ width: 140 }}
                    allowClear
                    value={rating}
                    options={[
                        { label: "有帮助", value: "up" },
                        { label: "无帮助", value: "down" },
                    ]}
                    onChange={(value) => {
                        setRating(value);
                        setCursors([undefined]);
                    }}
                />
                <RefreshButton
                    label="刷新用户反馈"
                    loading={loading}
                    onClick={() => setRevision((previous) => previous + 1)}
                />
            </Space>
            <Table<RunFeedbackReview>
                rowKey="runId"
                dataSource={items}
                loading={loading}
                pagination={false}
                columns={[
                    {
                        title: "评分",
                        render: (_, row) => (row.rating === "up" ? "有帮助" : "无帮助"),
                    },
                    { title: "租户", dataIndex: "tenantId" },
                    { title: "说明", dataIndex: "note", render: (note: string) => note || "—" },
                    {
                        title: "提交时间",
                        render: (_, row) => new Date(row.createdAt).toLocaleString(),
                    },
                    { title: "运行状态", render: (_, row) => row.errorCode ?? row.status },
                    {
                        title: "追踪",
                        render: (_, row) => (
                            <Space wrap>
                                <Link to={`/run-traces?runId=${encodeURIComponent(row.runId)}`}>
                                    查看运行轨迹
                                </Link>
                                <Button
                                    type="link"
                                    disabled={busy}
                                    onClick={() => onCreate(row.runId)}
                                >
                                    创建评测用例
                                </Button>
                            </Space>
                        ),
                    },
                ]}
            />
            <ListPagination
                page={cursors.length}
                pageSize={20}
                total={total}
                hasNext={nextCursor !== null}
                loading={loading}
                onChange={(page) =>
                    setCursors((previous) =>
                        page <= previous.length
                            ? previous.slice(0, page)
                            : [...previous, nextCursor ?? undefined],
                    )
                }
            />
        </>
    );
}
