/** 当前租户的评测用例和人工复测管理。 */
import type { AssistantApiTransport } from "@assistant/assistant-transport";
import type {
    EvaluationCase,
    EvaluationCommand,
    EvaluationDetail,
    EvaluationMaterial,
    EvaluationRecord,
    EvaluationStatus,
    EvaluationVerdict,
} from "@assistant/contracts";
import { EyeOutlined } from "@ant-design/icons";
import {
    Alert,
    Button,
    Descriptions,
    Form,
    Input,
    Modal,
    Select,
    Space,
    Table,
    Tooltip,
} from "antd";
import { useEffect, useRef, useState } from "react";
import { TrajectoryScopeView } from "./TrajectoryScopeView.js";
import { ListPagination } from "../../components/ListPagination.js";
import { QueryTableToolbar } from "../../components/QueryTableToolbar.js";
import { RefreshButton } from "../../components/RefreshButton.js";

const statuses = { pending: "待评审", ready: "可复测", closed: "已关闭" };
const verdicts = { pass: "通过", fail: "失败", unknown: "无法判定" };
const options = Object.entries(verdicts).map(([value, label]) => ({ value, label }));

/** 分页显示评测用例或记录，并管理选中用例。 */
export function RunEvaluationPanel({
    transport,
    caseId,
    records,
    onSelect,
}: {
    transport: AssistantApiTransport;
    caseId: string | undefined;
    records: boolean;
    onSelect: (id?: string) => void;
}) {
    const [status, setStatus] = useState<EvaluationStatus>();
    const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
    const cursor = cursors.at(-1);
    const [next, setNext] = useState<string | null>(null);
    const [cases, setCases] = useState<EvaluationCase[]>([]);
    const [results, setResults] = useState<EvaluationRecord[]>([]);
    const [detail, setDetail] = useState<EvaluationDetail>();
    const [error, setError] = useState<string>();
    const [loading, setLoading] = useState(false);
    const [revision, setRevision] = useState(0);
    const [traceRunId, setTraceRunId] = useState<string>();
    const previousTransport = useRef(transport);
    const refresh = () => setRevision((value) => value + 1);

    useEffect(() => {
        let active = true;
        setLoading(true);
        setError(undefined);
        // 同一用例刷新保留表单草稿；身份连接变化立即清除旧详情。
        if (previousTransport.current !== transport) {
            setDetail(undefined);
            previousTransport.current = transport;
        }
        setResults([]);
        setCases([]);
        setNext(null);
        const load = async () => {
            if (caseId || records) {
                const [page, selected] = await Promise.all([
                    transport.listEvaluationRecords(caseId, cursor),
                    caseId ? transport.getEvaluationCase(caseId) : undefined,
                ]);
                if (!active) return;
                setDetail(selected);
                setResults(page.items);
                setNext(page.nextCursor);
            } else {
                const page = await transport.listEvaluationCases(status, cursor);
                if (!active) return;
                setCases(page.items);
                setNext(page.nextCursor);
            }
        };
        void load()
            .catch((reason: unknown) => {
                if (active)
                    setError(reason instanceof Error ? reason.message : "评测数据读取失败。");
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [caseId, cursor, records, revision, status, transport]);

    return (
        <div className="run-evaluation-panel">
            {error && <Alert type="error" message={error} />}
            <QueryTableToolbar
                actions={
                    <>
                        {caseId && <Button onClick={() => onSelect()}>返回用例列表</Button>}
                        <RefreshButton
                            label={
                                caseId ? "刷新用例详情" : records ? "刷新评测记录" : "刷新评测用例"
                            }
                            onClick={refresh}
                            loading={loading}
                        />
                    </>
                }
            />
            {detail && (
                <CaseDetail
                    detail={detail}
                    transport={transport}
                    onSave={refresh}
                    onTrace={setTraceRunId}
                />
            )}
            {caseId || records ? (
                <Table
                    className="run-evaluation-results"
                    scroll={{ x: 1000 }}
                    rowKey={(row) => row.caseId + row.requestId}
                    loading={loading}
                    dataSource={results}
                    pagination={false}
                    expandable={{
                        columnWidth: 48,
                        expandedRowClassName: () => "run-evaluation-expanded-row",
                        expandedRowRender: (row) => (
                            <ol className="run-evaluation-findings">
                                {row.findings.map((finding, index) => (
                                    <li key={index}>
                                        {row.conditions?.[index] ??
                                            detail?.versions?.find(
                                                (version) => version.version === row.version,
                                            )?.material.conditions[index]}{" "}
                                        {verdicts[finding.verdict]} · {finding.reason}
                                    </li>
                                ))}
                            </ol>
                        ),
                    }}
                    columns={[
                        {
                            title: "用例",
                            render: (_, row) => (
                                <Button
                                    className="run-evaluation-case-link"
                                    type="link"
                                    onClick={() => onSelect(row.caseId)}
                                >
                                    {row.caseId}
                                </Button>
                            ),
                        },
                        {
                            title: "运行",
                            render: (_, row) => (
                                <Button
                                    className="run-evaluation-case-link"
                                    type="link"
                                    onClick={() => setTraceRunId(row.runId)}
                                >
                                    {row.runId}
                                </Button>
                            ),
                        },
                        { title: "版本", dataIndex: "version", width: 64 },
                        {
                            title: "结论",
                            width: 104,
                            className: "run-evaluation-verdict",
                            render: (_, row) => verdicts[row.verdict],
                        },
                        { title: "评审人", dataIndex: "actor" },
                        {
                            title: "评审时间",
                            render: (_, row) => new Date(row.createdAt).toLocaleString(),
                        },
                    ]}
                />
            ) : (
                <Table
                    rowKey="id"
                    loading={loading}
                    dataSource={cases}
                    pagination={false}
                    onChange={(_, filters, __, extra) => {
                        if (extra.action !== "filter") return;
                        const value = filters["status"]?.[0];
                        setStatus(
                            value === "pending" || value === "ready" || value === "closed"
                                ? value
                                : undefined,
                        );
                        setCursors([undefined]);
                    }}
                    columns={[
                        { title: "来源 Run", dataIndex: "sourceRunId" },
                        {
                            title: "状态",
                            key: "status",
                            width: 160,
                            filters: Object.entries(statuses).map(([value, text]) => ({
                                value,
                                text,
                            })),
                            filterMultiple: false,
                            filteredValue: status ? [status] : null,
                            render: (_, row) => statuses[row.status],
                        },
                        {
                            title: "创建时间",
                            render: (_, row) => new Date(row.createdAt).toLocaleString(),
                        },
                        {
                            title: "操作",
                            render: (_, row) => (
                                <Tooltip title="查看用例">
                                    <Button
                                        type="link"
                                        aria-label="查看用例"
                                        icon={<EyeOutlined />}
                                        onClick={() => onSelect(row.id)}
                                    />
                                </Tooltip>
                            ),
                        },
                    ]}
                />
            )}
            <ListPagination
                page={cursors.length}
                pageSize={20}
                hasNext={next !== null}
                loading={loading}
                onChange={(page) =>
                    setCursors((previous) =>
                        page <= previous.length
                            ? previous.slice(0, page)
                            : [...previous, next ?? undefined],
                    )
                }
            />
            <Modal
                title="运行轨迹"
                open={!!traceRunId}
                onCancel={() => setTraceRunId(undefined)}
                footer={null}
                width="100%"
                style={{ top: 0, maxWidth: "100vw", margin: 0, paddingBottom: 0 }}
                className="trajectory-modal"
                destroyOnHidden
                styles={{
                    container: { borderRadius: 0 },
                    header: { borderRadius: 0 },
                    body: {
                        flex: 1,
                        minHeight: 0,
                        padding: 0,
                        display: "flex",
                        flexDirection: "column",
                        overflow: "hidden",
                    },
                }}
            >
                {traceRunId && (
                    <TrajectoryScopeView
                        key={traceRunId}
                        scope={{ kind: "run", id: traceRunId }}
                        transport={transport}
                        isAdmin
                    />
                )}
            </Modal>
        </div>
    );
}

type FormValues = Omit<EvaluationMaterial, "conditions"> & {
    conditions: string;
    reason: string;
    runId: string;
    version: number;
    findings: { verdict: EvaluationVerdict; reason: string }[];
};

/** 展示已发布版本并提交评审或复测。 */
function CaseDetail({
    detail,
    transport,
    onSave,
    onTrace,
}: {
    detail: EvaluationDetail;
    transport: AssistantApiTransport;
    onSave: () => void;
    onTrace: (runId: string) => void;
}) {
    const [form] = Form.useForm<FormValues>();
    const [mode, setMode] = useState<"publish" | "close" | "record">();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const retry = useRef<{ key: string; requestId: string } | undefined>(undefined);
    const versions = detail.versions ?? [];
    const latest = versions[0];
    const version = Form.useWatch("version", form) ?? latest?.version;
    const conditions = versions.find((item) => item.version === version)?.material.conditions ?? [];

    const open = (action: NonNullable<typeof mode>) => {
        form.resetFields();
        setError(undefined);
        retry.current = undefined;
        if (action === "publish" && latest)
            form.setFieldsValue({
                ...latest.material,
                conditions: latest.material.conditions.join("\n"),
            });
        if (action === "record" && latest)
            form.setFieldsValue({ version: latest.version, runId: detail.sourceRunId });
        setMode(action);
    };
    const save = async (values: FormValues) => {
        if (!mode || busy) return;
        setError(undefined);
        setBusy(true);
        try {
            let command: EvaluationCommand;
            if (mode === "publish") {
                command = {
                    action: mode,
                    caseId: detail.id,
                    revision: detail.revision,
                    material: {
                        issue: values.issue,
                        input: values.input,
                        context: values.context ?? "",
                        conditions: values.conditions
                            .split("\n")
                            .map((line) => line.trim())
                            .filter(Boolean),
                    },
                };
            } else if (mode === "close") {
                command = {
                    action: mode,
                    caseId: detail.id,
                    revision: detail.revision,
                    reason: values.reason,
                };
            } else {
                const key = JSON.stringify([values.runId, values.version, values.findings]);
                if (retry.current?.key !== key)
                    retry.current = { key, requestId: crypto.randomUUID() };
                command = {
                    action: mode,
                    caseId: detail.id,
                    version: values.version,
                    runId: values.runId.trim(),
                    requestId: retry.current.requestId,
                    findings: values.findings,
                };
            }
            await transport.writeEvaluation(command);
            setMode(undefined);
            onSave();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "保存评测失败。");
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <Descriptions
                bordered
                size="small"
                column={1}
                items={[
                    { key: "state", label: "状态", children: statuses[detail.status] },
                    {
                        key: "source",
                        label: "来源",
                        children: detail.sourceAvailable ? (
                            <Button
                                className="run-evaluation-case-link"
                                type="link"
                                onClick={() => onTrace(detail.sourceRunId)}
                            >
                                查看原运行轨迹
                            </Button>
                        ) : (
                            "原运行轨迹不可用"
                        ),
                    },
                    ...(detail.sourceAvailable && detail.spanId
                        ? [{ key: "span", label: "关键步骤", children: detail.spanId }]
                        : []),
                    ...(detail.sourceRating
                        ? [
                              {
                                  key: "rating",
                                  label: "用户反馈",
                                  children: detail.sourceRating === "up" ? "有帮助" : "无帮助",
                              },
                          ]
                        : []),
                    ...(detail.closeReason
                        ? [{ key: "closed", label: "关闭原因", children: detail.closeReason }]
                        : []),
                    ...versions.map(({ version: number, material }) => ({
                        key: number,
                        label: `版本 ${number}`,
                        children: (
                            <div>
                                <div>问题：{material.issue}</div>
                                <div>复现输入：{material.input}</div>
                                {material.context && <div>上下文：{material.context}</div>}
                                <ol>
                                    {material.conditions.map((condition, index) => (
                                        <li key={index}>{condition}</li>
                                    ))}
                                </ol>
                            </div>
                        ),
                    })),
                ]}
            />
            <Space wrap size={8}>
                {detail.status !== "closed" && (
                    <Button type="primary" onClick={() => open("publish")}>
                        发布用例版本
                    </Button>
                )}
                {detail.status === "pending" && (
                    <Button onClick={() => open("close")}>关闭待评审项</Button>
                )}
                {detail.status === "ready" && (
                    <Button onClick={() => open("record")}>记录评测</Button>
                )}
            </Space>
            <Modal
                open={!!mode}
                forceRender
                title={
                    mode === "publish"
                        ? "发布用例版本"
                        : mode === "close"
                          ? "关闭待评审项"
                          : "记录评测"
                }
                okText="保存"
                confirmLoading={busy}
                onOk={() => form.submit()}
                onCancel={() => !busy && setMode(undefined)}
            >
                {error && (
                    <Alert
                        type="error"
                        message={error}
                        action={<RefreshButton size="small" label="刷新用例" onClick={onSave} />}
                    />
                )}
                <Form
                    form={form}
                    layout="vertical"
                    onFinish={(values) => void save(values)}
                    disabled={busy}
                >
                    {mode === "publish" && (
                        <>
                            <Form.Item name="issue" label="问题说明" rules={[{ required: true }]}>
                                <Input maxLength={1000} />
                            </Form.Item>
                            <Form.Item
                                name="input"
                                label="脱敏复现输入"
                                rules={[{ required: true }]}
                            >
                                <Input.TextArea maxLength={1000} />
                            </Form.Item>
                            <Form.Item name="context" label="脱敏上下文">
                                <Input.TextArea maxLength={1000} />
                            </Form.Item>
                            <Form.Item
                                name="conditions"
                                label="通过条件（每行一条）"
                                rules={[{ required: true }]}
                            >
                                <Input.TextArea rows={4} />
                            </Form.Item>
                        </>
                    )}
                    {mode === "close" && (
                        <Form.Item name="reason" label="关闭原因" rules={[{ required: true }]}>
                            <Input.TextArea maxLength={1000} />
                        </Form.Item>
                    )}
                    {mode === "record" && (
                        <>
                            <Form.Item
                                name="runId"
                                label="被评测 Run ID"
                                rules={[{ required: true }]}
                            >
                                <Input />
                            </Form.Item>
                            <Form.Item name="version" label="用例版本" rules={[{ required: true }]}>
                                <Select
                                    options={versions.map((item) => ({
                                        value: item.version,
                                        label: `版本 ${item.version}`,
                                    }))}
                                    onChange={() => form.setFieldValue("findings", [])}
                                />
                            </Form.Item>
                            {conditions.map((condition, index) => (
                                <div key={index}>
                                    <Form.Item
                                        name={["findings", index, "verdict"]}
                                        label={condition}
                                        rules={[{ required: true }]}
                                    >
                                        <Select options={options} />
                                    </Form.Item>
                                    <Form.Item
                                        name={["findings", index, "reason"]}
                                        label="判定理由"
                                        rules={[{ required: true }]}
                                    >
                                        <Input.TextArea maxLength={1000} />
                                    </Form.Item>
                                </div>
                            ))}
                        </>
                    )}
                </Form>
            </Modal>
        </>
    );
}
