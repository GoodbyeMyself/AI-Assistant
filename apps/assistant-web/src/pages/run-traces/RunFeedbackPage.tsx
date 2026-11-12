/** 管理端用户反馈列表。 */

import { OperationFeedback } from "@assistant/assistant-ui";
import type { AssistantApiTransport, RunFeedbackReview } from "@assistant/assistant-transport";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { Link } from "react-router-dom";
import { Select, Space, Table } from "antd";
import { useEffect, useState } from "react";
import { ListPagination } from "../../components/ListPagination.js";
import { RefreshButton } from "../../components/RefreshButton.js";
import "./run-traces.css";

/** 管理员筛选所有租户的用户反馈并打开对应运行轨迹。 */
export function RunFeedbackPage({ transport }: { transport: AssistantApiTransport }) {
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
        void transport.listRunFeedback(rating, cursor).then((result) => {
            if (!active) return;
            setItems(result.items);
            setNextCursor(result.nextCursor);
            setTotal(result.total);
        }).catch((reason: unknown) => {
            if (active) setError(reason instanceof Error ? reason.message : "无法读取 Run 反馈。");
        }).finally(() => {
            if (active) setLoading(false);
        });
        return () => {
            active = false;
        };
    }, [cursor, rating, revision, transport]);

    return (
        <PageContainer header={{ title: "用户反馈", subTitle: "查看所有租户最近 30 天的反馈" }}>
            <ProCard id="main-content">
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
                        { title: "评分", render: (_, row) => row.rating === "up" ? "有帮助" : "无帮助" },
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
                                <Link to={`/run-traces?runId=${encodeURIComponent(row.runId)}`}>
                                    查看运行轨迹
                                </Link>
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
            </ProCard>
        </PageContainer>
    );
}
