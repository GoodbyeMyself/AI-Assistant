/** 管理端用户反馈列表。 */

import { OperationFeedback } from "@assistant/assistant-ui";
import type { AssistantApiTransport, RunFeedbackReview } from "@assistant/assistant-transport";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { Link } from "react-router-dom";
import { Button, Select, Space, Table } from "antd";
import { useEffect, useState } from "react";

/** 管理员筛选当前租户的用户反馈并打开对应运行轨迹。 */
export function RunFeedbackPage({ transport }: { transport: AssistantApiTransport }) {
    const [rating, setRating] = useState<RunFeedbackReview["rating"]>();
    const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
    const [items, setItems] = useState<RunFeedbackReview[]>([]);
    const [nextCursor, setNextCursor] = useState<string | null>(null);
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
        void transport.listRunFeedback(rating, cursor).then((result) => {
            if (!active) return;
            setItems(result.items);
            setNextCursor(result.nextCursor);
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
        <PageContainer header={{ title: "用户反馈", subTitle: "查看本租户最近 30 天的反馈" }}>
            <ProCard id="main-content">
                <OperationFeedback content={error} />
                <Space wrap>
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
                    <Button onClick={() => setRevision((previous) => previous + 1)}>刷新</Button>
                </Space>
                <Table<RunFeedbackReview>
                    rowKey="runId"
                    dataSource={items}
                    loading={loading}
                    pagination={false}
                    columns={[
                        { title: "评分", render: (_, row) => row.rating === "up" ? "有帮助" : "无帮助" },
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
                <Space>
                    <Button
                        disabled={loading || cursors.length < 2}
                        onClick={() => setCursors((previous) => previous.slice(0, -1))}
                    >
                        上一页
                    </Button>
                    <Button
                        disabled={loading || !nextCursor}
                        onClick={() => setCursors((previous) => [...previous, nextCursor ?? undefined])}
                    >
                        下一页
                    </Button>
                </Space>
            </ProCard>
        </PageContainer>
    );
}
