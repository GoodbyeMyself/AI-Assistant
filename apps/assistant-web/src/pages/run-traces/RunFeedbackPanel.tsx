/** 会话管理中的反馈筛选和 Run 定位。 */

import { OperationFeedback } from "@assistant/assistant-ui";
import type { AssistantApiTransport, RunFeedbackReview } from "@assistant/assistant-transport";
import { Button, Modal, Select, Space, Table } from "antd";
import { useEffect, useState } from "react";

interface RunFeedbackPanelProps {
    transport: AssistantApiTransport;
    onOpenRun: (runId: string) => void;
}

/** 管理员按评分筛选当前租户的反馈并打开对应追踪。 */
export function RunFeedbackPanel({ transport, onOpenRun }: RunFeedbackPanelProps) {
    const [open, setOpen] = useState(false);
    const [rating, setRating] = useState<RunFeedbackReview["rating"]>();
    const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
    const [items, setItems] = useState<RunFeedbackReview[]>([]);
    const [nextCursor, setNextCursor] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string>();
    const [revision, setRevision] = useState(0);
    const cursor = cursors.at(-1);

    useEffect(() => {
        if (!open) return;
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
    }, [cursor, open, rating, revision, transport]);

    return (
        <>
            <Button onClick={() => setOpen(true)}>Run 反馈</Button>
            <Modal title="Run 反馈" open={open} onCancel={() => setOpen(false)} footer={null} width={860}>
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
                        { title: "运行状态", render: (_, row) => row.errorCode ?? row.status },
                        {
                            title: "追踪",
                            render: (_, row) => (
                                <Button
                                    type="link"
                                    onClick={() => {
                                        setOpen(false);
                                        onOpenRun(row.runId);
                                    }}
                                >
                                    查看 Run
                                </Button>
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
            </Modal>
        </>
    );
}
