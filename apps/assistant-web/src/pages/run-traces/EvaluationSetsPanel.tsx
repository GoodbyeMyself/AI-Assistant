/** 管理用例集草稿和查看已发布的固定版本。 */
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
import { Alert, Button, Descriptions, Input, InputNumber, Select, Space, Table } from "antd";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { EvaluationExperiment } from "@assistant/contracts";
import { ListPagination } from "../../components/ListPagination.js";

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
    const [name, setName] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [refresh, setRefresh] = useState(0);
    const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
    const cursor = cursors.at(-1);
    const list = useRead<EvaluationPage<EvaluationSet> | undefined>(
        () => (id ? Promise.resolve(undefined) : transport.listEvaluationSets(cursor)),
        [transport, id, cursor, refresh],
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
            setName("");
            if (command.action === "create") onSelect(result.id);
            setRefresh((n) => n + 1);
        } catch (reason) {
            setError(message(reason));
        } finally {
            setBusy(false);
        }
    }

    const failure = error ?? (id ? detail.error : list.error);
    return (
        <Space direction="vertical" size={16} style={{ display: "flex" }}>
            {failure && <Alert type="error" message={failure} />}
            {id ? (
                <>
                    <Space wrap>
                        <Button disabled={busy} onClick={() => onSelect()}>
                            返回用例集列表
                        </Button>
                        <Button disabled={busy} onClick={() => setRefresh((n) => n + 1)}>
                            刷新
                        </Button>
                    </Space>
                    {currentDetail && (
                        <SetDetail
                            key={`${id}:${version ?? "draft"}:${currentDetail.revision}`}
                            detail={currentDetail}
                            transport={transport}
                            busy={busy}
                            onSelect={onSelect}
                            write={write}
                        />
                    )}
                    {!currentDetail && !detail.error && <span>正在加载用例集…</span>}
                </>
            ) : (
                <>
                    <Space wrap>
                        <Input
                            aria-label="用例集名称"
                            placeholder="用例集名称"
                            maxLength={100}
                            value={name}
                            onChange={(event) => setName(event.target.value)}
                        />
                        <Button
                            type="primary"
                            loading={busy}
                            disabled={!name.trim()}
                            onClick={() => void write({ action: "create", name })}
                        >
                            创建用例集
                        </Button>
                    </Space>
                    <Table<EvaluationSet>
                        rowKey="id"
                        pagination={false}
                        dataSource={list.value?.items}
                        loading={!list.value && !list.error}
                        columns={[
                            {
                                title: "名称",
                                render: (_, row) => (
                                    <Button type="link" onClick={() => onSelect(row.id)}>
                                        {row.name}
                                    </Button>
                                ),
                            },
                            { title: "草稿用例数", render: (_, row) => row.members.length },
                            {
                                title: "最新发布版本",
                                render: (_, row) => row.publishedVersion || "未发布",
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
                </>
            )}
        </Space>
    );
}

function SetDetail({
    detail,
    transport,
    busy,
    onSelect,
    write,
}: {
    detail: EvaluationSetDetail;
    transport: AssistantApiTransport;
    busy: boolean;
    onSelect: (id?: string, version?: number) => void;
    write: (command: EvaluationSetCommand) => Promise<void>;
}) {
    const [members, setMembers] = useState(detail.resolved);
    const [pick, setPick] = useState(false);
    const [version, setVersion] = useState(detail.selected?.version ?? detail.publishedVersion);
    const draft = !detail.selected;
    const dirty =
        draft && JSON.stringify(members.map(ref)) !== JSON.stringify(detail.members.map(ref));
    return (
        <Space direction="vertical" size={16} style={{ display: "flex" }}>
            <Descriptions
                items={[
                    { key: "name", label: "用例集", children: detail.name },
                    {
                        key: "version",
                        label: "当前查看",
                        children: draft ? "草稿" : `版本 ${detail.selected?.version}`,
                    },
                ]}
            />
            {detail.publishedVersion > 0 && (
                <Space wrap>
                    {!draft && <Button onClick={() => onSelect(detail.id)}>查看草稿</Button>}
                    <InputNumber
                        aria-label="发布版本号"
                        min={1}
                        max={detail.publishedVersion}
                        precision={0}
                        value={version}
                        onChange={(value) => {
                            if (value !== null) setVersion(value);
                        }}
                    />
                    <Button
                        disabled={dirty || busy || version < 1 || version > detail.publishedVersion}
                        onClick={() => onSelect(detail.id, version)}
                    >
                        查看发布版本
                    </Button>
                </Space>
            )}
            {draft && (
                <Space wrap>
                    <Button
                        disabled={busy || members.length >= 20}
                        onClick={() => setPick((previous) => !previous)}
                    >
                        添加已发布用例
                    </Button>
                    <Button
                        loading={busy}
                        disabled={!dirty || members.some((item) => !item.material)}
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
                        type="primary"
                        loading={busy}
                        disabled={
                            dirty || members.length === 0 || members.some((item) => !item.material)
                        }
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
            {draft && pick && (
                <MemberPicker
                    transport={transport}
                    members={members}
                    disabled={busy || members.length >= 20}
                    add={(member) => {
                        setMembers((previous) => [...previous, member]);
                        setPick(false);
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
                pagination={false}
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
                                      <Button
                                          type="link"
                                          disabled={busy}
                                          onClick={() =>
                                              setMembers((previous) =>
                                                  previous.filter(
                                                      (item) => item.caseId !== member.caseId,
                                                  ),
                                              )
                                          }
                                      >
                                          移除
                                      </Button>
                                  ),
                              },
                          ]
                        : []),
                ]}
            />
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
                <Button
                    type="primary"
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
                </Button>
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
                        <Button
                            onClick={() => {
                                setExperimentId(undefined);
                                setExperiment(undefined);
                                setRequestId(crypto.randomUUID());
                            }}
                        >
                            新建实验
                        </Button>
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
    const selected =
        detail.value?.id === caseId
            ? detail.value?.versions?.find((item) => item.version === version)
            : undefined;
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
                    value={version}
                    disabled={!caseId || detail.value?.id !== caseId}
                    options={(detail.value?.versions ?? []).map((item) => ({
                        label: `版本 ${item.version}`,
                        value: item.version,
                    }))}
                    onChange={setVersion}
                />
                <Button
                    disabled={
                        disabled ||
                        !selected ||
                        !caseId ||
                        members.some((item) => item.caseId === caseId)
                    }
                    onClick={() => {
                        if (caseId && selected) add({ caseId, ...selected });
                    }}
                >
                    添加到草稿
                </Button>
            </Space>
            {selected && <span>{selected.material.issue}</span>}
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
        </Space>
    );
}
