/** 管理用例集草稿和查看已发布的固定版本。 */
import { DeleteOutlined, EditOutlined, EyeOutlined } from "@ant-design/icons";
import { RowActionButton } from "../../components/RowActionButton.js";
import { CreateButton } from "../../components/CreateButton.js";
import type { AssistantApiTransport } from "@assistant/assistant-transport";
import type {
    EvaluationCase,
    EvaluationDetail,
    EvaluationPage,
    EvaluationSet,
    EvaluationSetCommand,
    EvaluationSetDetail,
    EvaluationSetMember,
} from "@assistant/contracts";
import { Alert, Button, Drawer, Empty, Form, Input, Modal, Select, Space, Table, Tag } from "antd";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { EvaluationExperiment } from "@assistant/contracts";
import { ListPagination } from "../../components/ListPagination.js";
import { QueryTableToolbar } from "../../components/QueryTableToolbar.js";

function useRead<T>(read: () => Promise<T>, dependencies: readonly unknown[]) {
    const [value, setValue] = useState<T>();
    const [error, setError] = useState<string>();
    useEffect(() => {
        let active = true;
        setValue(undefined);
        setError(undefined);
        void read().then(
            (result) => {
                if (active) setValue(result);
            },
            (reason: unknown) => {
                if (active) setError(message(reason));
            },
        );
        return () => {
            active = false;
        };
        // The caller supplies the identity of the request.
    }, dependencies);
    return { value, error };
}

const message = (reason: unknown) =>
    reason instanceof Error ? reason.message : "用例集操作失败，请重试。";

export function EvaluationSetsPanel({
    transport,
    id,
    version,
    onSelect,
}: {
    transport: AssistantApiTransport;
    id: string | undefined;
    version: number | undefined;
    onSelect: (id?: string, version?: number) => void;
}) {
    const [creating, setCreating] = useState(false);
    const [createName, setCreateName] = useState("");
    const [createMembers, setCreateMembers] = useState<EvaluationSetDetail["resolved"]>([]);
    const [busy, setBusy] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [confirmDiscard, setConfirmDiscard] = useState(false);
    const [error, setError] = useState<string>();
    const [refresh, setRefresh] = useState(0);
    const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
    const cursor = cursors.at(-1);
    const list = useRead<EvaluationPage<EvaluationSet>>(
        () => transport.listEvaluationSets(cursor),
        [transport, cursor, refresh],
    );
    const detail = useRead<EvaluationSetDetail | undefined>(
        () => (id ? transport.getEvaluationSet(id, version) : Promise.resolve(undefined)),
        [transport, id, version, refresh],
    );
    const currentDetail =
        detail.value?.id === id && detail.value?.selected?.version === version
            ? detail.value
            : undefined;

    async function write(command: EvaluationSetCommand) {
        setBusy(true);
        setError(undefined);
        try {
            const result = await transport.writeEvaluationSet(command);
            if (command.action === "create") {
                setCreating(false);
                onSelect(result.id);
            }
            if (command.action === "publish" && currentDetail)
                onSelect(command.id, currentDetail.publishedVersion + 1);
            setDirty(false);
            setRefresh((n) => n + 1);
        } catch (reason) {
            setError(message(reason));
        } finally {
            setBusy(false);
        }
    }

    function closeDetail() {
        setConfirmDiscard(false);
        setDirty(false);
        setError(undefined);
        onSelect();
    }

    return (
        <Space direction="vertical" size={8} style={{ display: "flex" }}>
            {list.error && <Alert type="error" message={list.error} />}
            <Drawer
                title={currentDetail?.name ?? "用例集配置"}
                open={Boolean(id)}
                size="min(960px, 100vw)"
                destroyOnHidden
                mask={{ closable: false }}
                keyboard={!busy}
                closable={busy ? false : { placement: "end" }}
                onClose={() => {
                    if (dirty) setConfirmDiscard(true);
                    else closeDetail();
                }}
            >
                {confirmDiscard && dirty && (
                    <Alert
                        type="warning"
                        showIcon
                        title="草稿有未保存的修改"
                        description="选择继续编辑可返回草稿并保存。"
                        style={{ marginBottom: 16 }}
                        action={
                            <Space wrap>
                                <Button size="small" danger disabled={busy} onClick={closeDetail}>
                                    放弃修改
                                </Button>
                                <Button
                                    size="small"
                                    type="primary"
                                    onClick={() => setConfirmDiscard(false)}
                                >
                                    继续编辑
                                </Button>
                            </Space>
                        }
                    />
                )}
                {(error ?? detail.error) && <Alert type="error" message={error ?? detail.error} />}
                {currentDetail && (
                    <SetDetail
                        key={`${id}:${version ?? "draft"}:${currentDetail.revision}`}
                        detail={currentDetail}
                        transport={transport}
                        busy={busy}
                        onSelect={onSelect}
                        write={write}
                        onDirtyChange={setDirty}
                    />
                )}
                {!currentDetail && !detail.error && <span>正在加载用例集…</span>}
            </Drawer>
            <QueryTableToolbar
                actions={
                    <CreateButton
                        onClick={() => {
                            setError(undefined);
                            setCreateName("");
                            setCreateMembers([]);
                            setCreating(true);
                        }}
                    >
                        创建用例集
                    </CreateButton>
                }
            />
            <Modal
                title="创建用例集"
                open={creating}
                width={760}
                destroyOnHidden
                okText="保存草稿"
                cancelText="取消"
                confirmLoading={busy}
                okButtonProps={{ disabled: !createName.trim() }}
                cancelButtonProps={{ disabled: busy }}
                onCancel={() => {
                    if (!busy) {
                        setCreating(false);
                        setError(undefined);
                    }
                }}
                onOk={() =>
                    void write({
                        action: "create",
                        name: createName,
                        members: createMembers.map(ref),
                    })
                }
            >
                {error && <Alert type="error" message={error} />}
                <Form layout="vertical">
                    <Form.Item label="用例集名称" htmlFor="evaluation-set-name" required>
                        <Input
                            id="evaluation-set-name"
                            placeholder="例如：项目查询回归"
                            maxLength={100}
                            value={createName}
                            disabled={busy}
                            onChange={(event) => setCreateName(event.target.value)}
                        />
                    </Form.Item>
                    <Form.Item
                        label={`已选用例（${createMembers.length}/20）`}
                        extra="可先保存草稿，之后再补充用例。"
                    >
                        <Space direction="vertical" style={{ display: "flex" }}>
                            {createMembers.map((member) => (
                                <Space key={member.caseId} wrap>
                                    <span>
                                        {member.material?.issue ?? member.caseId} · 版本{" "}
                                        {member.version}
                                    </span>
                                    <Button
                                        type="link"
                                        disabled={busy}
                                        onClick={() =>
                                            setCreateMembers((items) =>
                                                items.filter(
                                                    (item) => item.caseId !== member.caseId,
                                                ),
                                            )
                                        }
                                    >
                                        移除
                                    </Button>
                                </Space>
                            ))}
                            <MemberPicker
                                transport={transport}
                                members={createMembers}
                                disabled={busy || createMembers.length >= 20}
                                add={(member) => setCreateMembers((items) => [...items, member])}
                            />
                        </Space>
                    </Form.Item>
                </Form>
            </Modal>
            <Table<EvaluationSet>
                rowKey="id"
                pagination={false}
                dataSource={list.value?.items}
                loading={!list.value && !list.error}
                locale={{
                    emptyText: (
                        <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="还没有用例集。点击「创建用例集」开始配置。"
                        />
                    ),
                }}
                columns={[
                    { title: "名称", dataIndex: "name" },
                    { title: "草稿用例数", render: (_, row) => row.members.length },
                    {
                        title: "最新发布版本",
                        render: (_, row) =>
                            row.publishedVersion ? (
                                <Tag>版本 {row.publishedVersion}</Tag>
                            ) : (
                                <Tag>未发布</Tag>
                            ),
                    },
                    {
                        title: "操作",
                        key: "actions",
                        width: 160,
                        render: (_, row) => (
                            <Space>
                                <RowActionButton
                                    label="编辑"
                                    icon={<EditOutlined />}
                                    onClick={() => onSelect(row.id)}
                                />
                                {row.publishedVersion > 0 && (
                                    <RowActionButton
                                        label="查看版本"
                                        icon={<EyeOutlined />}
                                        onClick={() => onSelect(row.id, row.publishedVersion)}
                                    />
                                )}
                            </Space>
                        ),
                    },
                ]}
            />
            <ListPagination
                page={cursors.length}
                pageSize={20}
                hasNext={Boolean(list.value?.nextCursor)}
                loading={!list.value && !list.error}
                onChange={(page) =>
                    setCursors((previous) =>
                        page <= previous.length
                            ? previous.slice(0, page)
                            : [...previous, list.value?.nextCursor ?? undefined],
                    )
                }
            />
        </Space>
    );
}

function SetDetail({
    detail,
    transport,
    busy,
    onSelect,
    write,
    onDirtyChange,
}: {
    detail: EvaluationSetDetail;
    transport: AssistantApiTransport;
    busy: boolean;
    onSelect: (id?: string, version?: number) => void;
    write: (command: EvaluationSetCommand) => Promise<void>;
    onDirtyChange: (dirty: boolean) => void;
}) {
    const [members, setMembers] = useState(detail.resolved);
    const [pick, setPick] = useState(false);
    const [page, setPage] = useState(1);
    const pageSize = 5;
    const currentPage = Math.min(page, Math.max(1, Math.ceil(members.length / pageSize)));
    const draft = !detail.selected;
    const dirty =
        draft && JSON.stringify(members.map(ref)) !== JSON.stringify(detail.members.map(ref));
    useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
    const unavailable = members.some((item) => !item.material);
    return (
        <Space direction="vertical" size={8} style={{ display: "flex" }}>
            <QueryTableToolbar
                filters={
                    <>
                        <label htmlFor="evaluation-set-version-filter">版本</label>
                        <Select
                            id="evaluation-set-version-filter"
                            style={{ minWidth: 160 }}
                            value={detail.selected?.version ?? 0}
                            disabled={dirty || busy}
                            options={[
                                { label: "草稿", value: 0 },
                                ...Array.from({ length: detail.publishedVersion }, (_, i) => ({
                                    label: `版本 ${detail.publishedVersion - i}`,
                                    value: detail.publishedVersion - i,
                                })),
                            ]}
                            onChange={(version) => onSelect(detail.id, version || undefined)}
                        />
                    </>
                }
                actions={
                    draft &&
                    (pick ? (
                        <Button disabled={busy} aria-expanded onClick={() => setPick(false)}>
                            收起选择
                        </Button>
                    ) : (
                        <CreateButton
                            disabled={busy || members.length >= 20}
                            aria-expanded={false}
                            onClick={() => setPick(true)}
                        >
                            添加用例
                        </CreateButton>
                    ))
                }
            />
            {draft && unavailable && <Alert type="warning" message="请先移除已失效的用例。" />}
            {draft && pick && (
                <MemberPicker
                    transport={transport}
                    members={members}
                    disabled={busy || members.length >= 20}
                    add={(member) => {
                        setMembers((previous) => [...previous, member]);
                        setPage(Math.ceil((members.length + 1) / pageSize));
                    }}
                />
            )}
            {detail.selected && (
                <ExperimentProgress
                    transport={transport}
                    setId={detail.id}
                    version={detail.selected.version}
                />
            )}
            <Table
                rowKey="caseId"
                dataSource={members}
                pagination={{
                    current: currentPage,
                    pageSize,
                    hideOnSinglePage: true,
                    showSizeChanger: false,
                    onChange: setPage,
                }}
                columns={[
                    {
                        title: "用例",
                        render: (_, member) => member.material?.issue ?? "用例已失效",
                    },
                    { title: "版本", dataIndex: "version", width: 75 },
                    { title: "复现输入", render: (_, member) => member.material?.input ?? "—" },
                    {
                        title: "通过条件",
                        render: (_, member) =>
                            member.material ? (
                                <ol>
                                    {member.material.conditions.map((condition, i) => (
                                        <li key={i}>{condition}</li>
                                    ))}
                                </ol>
                            ) : (
                                "—"
                            ),
                    },
                    ...(draft
                        ? [
                              {
                                  title: "操作",
                                  render: (_: unknown, member: EvaluationSetMember) => (
                                      <RowActionButton
                                          label="移除"
                                          icon={<DeleteOutlined />}
                                          disabled={busy}
                                          onClick={() => {
                                              setMembers((previous) =>
                                                  previous.filter(
                                                      (item) => item.caseId !== member.caseId,
                                                  ),
                                              );
                                              setPage(
                                                  Math.min(
                                                      currentPage,
                                                      Math.max(
                                                          1,
                                                          Math.ceil(
                                                              (members.length - 1) / pageSize,
                                                          ),
                                                      ),
                                                  ),
                                              );
                                          }}
                                      />
                                  ),
                              },
                          ]
                        : []),
                ]}
            />
            {draft && (
                <Space wrap>
                    <Button
                        type={dirty ? "primary" : "default"}
                        loading={busy}
                        disabled={!dirty || unavailable}
                        onClick={() =>
                            void write({
                                action: "save",
                                id: detail.id,
                                revision: detail.revision,
                                members: members.map(ref),
                            })
                        }
                    >
                        保存草稿
                    </Button>
                    <Button
                        type={!dirty ? "primary" : "default"}
                        loading={busy}
                        disabled={dirty || members.length === 0 || unavailable}
                        onClick={() =>
                            void write({
                                action: "publish",
                                id: detail.id,
                                revision: detail.revision,
                            })
                        }
                    >
                        发布固定版本
                    </Button>
                </Space>
            )}
        </Space>
    );
}

const ref = ({ caseId, version }: EvaluationSetMember) => ({ caseId, version });

function ExperimentProgress({
    transport,
    setId,
    version,
}: {
    transport: AssistantApiTransport;
    setId: string;
    version: number;
}) {
    const [requestId, setRequestId] = useState(() => crypto.randomUUID());
    const [id, setExperimentId] = useState<string>();
    const [experiment, setExperiment] = useState<EvaluationExperiment>();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string>();
    useEffect(() => {
        if (!id) return;
        let active = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const poll = async () => {
            try {
                const value = await transport.getEvaluationExperiment(id);
                if (!active) return;
                setError(undefined);
                setExperiment(value);
                if (value.status === "queued" || value.status === "running")
                    timer = setTimeout(() => void poll(), 2000);
            } catch (reason) {
                if (!active) return;
                setError(message(reason));
                timer = setTimeout(() => void poll(), 5000);
            }
        };
        void poll();
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [id, transport]);
    const labels = {
        queued: "等待执行",
        dispatching: "正在启动",
        running: "执行中",
        completed: "执行完成",
        failed: "执行失败",
        cancelled: "已取消",
        unknown: "无法确认",
        authorization_required: "需要重新登录",
    };
    return (
        <Space direction="vertical" style={{ display: "flex" }}>
            {!id && (
                <CreateButton
                    loading={loading}
                    onClick={() => {
                        setLoading(true);
                        setError(undefined);
                        void transport
                            .startEvaluationExperiment({ setId, version, requestId })
                            .then(
                                (result) => setExperimentId(result.id),
                                (reason: unknown) => setError(message(reason)),
                            )
                            .finally(() => setLoading(false));
                    }}
                >
                    启动只读实验
                </CreateButton>
            )}
            {error && <Alert type="error" message={error} />}
            {id && !experiment && !error && <span>正在读取实验进度…</span>}
            {experiment && (
                <>
                    <span>
                        {labels[experiment.status]} · 模型调用 {experiment.modelCalls} / 100
                    </span>
                    <Table
                        rowKey="position"
                        pagination={false}
                        dataSource={experiment.entries}
                        columns={[
                            { title: "用例", dataIndex: "caseId" },
                            { title: "执行状态", render: (_, entry) => labels[entry.status] },
                            {
                                title: "运行",
                                render: (_, entry) =>
                                    entry.runId ? (
                                        <Link to={`/run-traces?runId=${entry.runId}`}>
                                            查看运行轨迹
                                        </Link>
                                    ) : (
                                        "—"
                                    ),
                            },
                        ]}
                    />
                    {!["queued", "running"].includes(experiment.status) && (
                        <CreateButton
                            onClick={() => {
                                setExperimentId(undefined);
                                setExperiment(undefined);
                                setRequestId(crypto.randomUUID());
                            }}
                        >
                            新建实验
                        </CreateButton>
                    )}
                </>
            )}
        </Space>
    );
}

function MemberPicker({
    transport,
    members,
    disabled,
    add,
}: {
    transport: AssistantApiTransport;
    members: EvaluationSetMember[];
    disabled: boolean;
    add: (member: EvaluationSetDetail["resolved"][number]) => void;
}) {
    const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
    const cursor = cursors.at(-1);
    const [caseId, setCaseId] = useState<string>();
    const [version, setVersion] = useState<number>();
    const list = useRead<EvaluationPage<EvaluationCase>>(
        () => transport.listEvaluationCases("ready", cursor),
        [transport, cursor],
    );
    const detail = useRead<EvaluationDetail | undefined>(
        () => (caseId ? transport.getEvaluationCase(caseId) : Promise.resolve(undefined)),
        [transport, caseId],
    );
    const versions = detail.value?.id === caseId ? (detail.value?.versions ?? []) : [];
    const selected = versions.find((item) => item.version === (version ?? versions[0]?.version));
    const error = list.error ?? detail.error;
    return (
        <Space direction="vertical">
            {error && <Alert type="error" message={error} />}
            <Space wrap>
                <Select
                    aria-label="选择已发布用例"
                    placeholder="选择用例 ID"
                    style={{ width: 340 }}
                    value={caseId ?? null}
                    loading={!list.value && !list.error}
                    options={(list.value?.items ?? []).map((item) => ({
                        label: item.id,
                        value: item.id,
                        disabled: members.some((member) => member.caseId === item.id),
                    }))}
                    onChange={(id: string) => {
                        setCaseId(id);
                        setVersion(undefined);
                    }}
                />
                <Select
                    aria-label="选择用例版本"
                    placeholder="选择版本"
                    style={{ width: 150 }}
                    value={selected?.version}
                    disabled={!versions.length}
                    options={versions.map((item) => ({
                        label: `版本 ${item.version}`,
                        value: item.version,
                    }))}
                    onChange={setVersion}
                />
                <CreateButton
                    disabled={
                        disabled ||
                        !selected ||
                        !caseId ||
                        members.some((item) => item.caseId === caseId)
                    }
                    onClick={() => {
                        if (caseId && selected) {
                            add({ caseId, ...selected });
                            setCaseId(undefined);
                            setVersion(undefined);
                        }
                    }}
                >
                    添加到草稿
                </CreateButton>
            </Space>
            {selected && <span>{selected.material.issue}</span>}
            {(cursors.length > 1 || list.value?.nextCursor) && (
                <ListPagination
                    page={cursors.length}
                    pageSize={20}
                    hasNext={Boolean(list.value?.nextCursor)}
                    loading={!list.value && !list.error}
                    onChange={(page) => {
                        setCaseId(undefined);
                        setVersion(undefined);
                        setCursors((previous) =>
                            page <= previous.length
                                ? previous.slice(0, page)
                                : [...previous, list.value?.nextCursor ?? undefined],
                        );
                    }}
                />
            )}
        </Space>
    );
}
