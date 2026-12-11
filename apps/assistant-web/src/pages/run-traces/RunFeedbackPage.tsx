/** 管理端用户反馈列表。 */

import { CreateButton } from "../../components/CreateButton.js";
import { OperationFeedback } from "@assistant/assistant-ui";
import type { AssistantApiTransport, RunFeedbackReview } from "@assistant/assistant-transport";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ApartmentOutlined, PlusOutlined } from "@ant-design/icons";
import { RowActionButton } from "../../components/RowActionButton.js";
import { Alert, Space, Table, Tabs } from "antd";
import { useEffect, useState } from "react";
import { ListPagination } from "../../components/ListPagination.js";
import { RefreshButton } from "../../components/RefreshButton.js";
import { QueryTableToolbar } from "../../components/QueryTableToolbar.js";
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
                            <CreateButton loading={busy} onClick={() => void create(runId)}>
                                从此 Run 创建评测用例
                            </CreateButton>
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
    const navigate = useNavigate();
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
            <QueryTableToolbar
                actions={
                    <RefreshButton
                        label="刷新用户反馈"
                        loading={loading}
                        onClick={() => setRevision((previous) => previous + 1)}
                    />
                }
            />
            <Table<RunFeedbackReview>
                rowKey="runId"
                dataSource={items}
                loading={loading}
                pagination={false}
                onChange={(_, filters, __, extra) => {
                    if (extra.action !== "filter") return;
                    const value = filters["rating"]?.[0];
                    setRating(value === "up" || value === "down" ? value : undefined);
                    setCursors([undefined]);
                }}
                columns={[
                    {
                        title: "评分",
                        key: "rating",
                        width: 136,
                        filters: [
                            { text: "有帮助", value: "up" },
                            { text: "无帮助", value: "down" },
                        ],
                        filterMultiple: false,
                        filteredValue: rating ? [rating] : null,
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
                        title: "操作",
                        render: (_, row) => (
                            <Space wrap>
                                <RowActionButton
                                    label="查看运行轨迹"
                                    icon={<ApartmentOutlined />}
                                    onClick={() =>
                                        void navigate(
                                            `/run-traces?runId=${encodeURIComponent(row.runId)}`,
                                        )
                                    }
                                />
                                <RowActionButton
                                    label="创建评测用例"
                                    icon={<PlusOutlined />}
                                    disabled={busy}
                                    onClick={() => onCreate(row.runId)}
                                />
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
