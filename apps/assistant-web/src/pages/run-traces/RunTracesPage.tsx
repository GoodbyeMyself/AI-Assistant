/** 会话管理：会话轨迹、执行记录与单次轨迹弹窗，保留外层正文治理。 */
import { SearchInput } from "../../components/SearchInput.js";
import { OperationFeedback } from "@assistant/assistant-ui";
import { ListPagination } from "../../components/ListPagination.js";
import { QueryTableToolbar } from "../../components/QueryTableToolbar.js";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { Badge, Button, Modal, Space, Table, Tag, Tooltip, Typography } from "antd";
import { useEffect, useState } from "react";
import { ApartmentOutlined, ArrowLeftOutlined, UnorderedListOutlined } from "@ant-design/icons";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CreateButton } from "../../components/CreateButton.js";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import type { RunTraceSummary, RunTracePage } from "@assistant/contracts";
import { TraceGovernancePanel } from "./TraceGovernancePanel.js";
import { TrajectoryScopeView } from "./TrajectoryScopeView.js";
import type { TrajectoryScope } from "./trajectory-feed.js";
import { statusLabels } from "./trajectory-model.js";
import { accountRequest, type AccountRow, type PlatformUser } from "../accounts/api.js";
import "./run-traces.css";

/** 展示会话名称及删除状态。 */
function TraceSessionName({ run }: { run: RunTraceSummary }) {
    return (
        <span className="run-traces-session-name">
            <Typography.Text ellipsis style={{ maxWidth: 240 }} title={run.sessionTitle}>
                {run.sessionTitle || "未命名会话"}
            </Typography.Text>
            {run.sessionStatus === "deleted" && (
                <Tooltip title="已删除" trigger={["hover", "focus"]}>
                    <span tabIndex={0} aria-label="已删除">
                        <Badge status="error" />
                    </span>
                </Tooltip>
            )}
        </span>
    );
}

export function RunTracesPage({
    transport,
    isAdmin,
}: {
    transport: AssistantApiTransport;
    isAdmin: boolean;
}) {
    const [params, setParams] = useSearchParams();
    const navigate = useNavigate();
    const linkedRunId = isAdmin ? params.get("runId") : null;
    const [sessionName, setSessionName] = useState(params.get("sessionName") ?? "");
    const [filter, setFilter] = useState(params.get("sessionName") ?? "");
    const [runSession, setRunSession] = useState<string>();
    const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
    const cursor = cursors.at(-1);
    const [page, setPage] = useState<RunTracePage>({ items: [] });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string>();
    const [refresh, setRefresh] = useState(0);
    const [selectedScope, setScope] = useState<TrajectoryScope>();
    const scope: TrajectoryScope | undefined =
        selectedScope ?? (linkedRunId ? { kind: "run", id: linkedRunId } : undefined);
    const [scopeTitle, setScopeTitle] = useState("");
    const [ownerNames, setOwnerNames] = useState<Record<string, string>>({});

    // 仅管理员读取既有账号目录，普通用户只读取本人；展示名不拼接内部身份 ID。
    useEffect(() => {
        let disposed = false;
        setOwnerNames({});
        const names = isAdmin
            ? accountRequest<{ items: AccountRow[] }>("users").then((result) =>
                  Object.fromEntries(result.items.map((user) => [user.id, user.displayName])),
              )
            : accountRequest<PlatformUser>("session").then((user) => ({
                  [user.id]: user.displayName,
              }));
        void names.then(
            (value) => {
                if (!disposed) setOwnerNames(value);
            },
            () => {
                if (!disposed) setOwnerNames({});
            },
        );
        return () => {
            disposed = true;
        };
    }, [isAdmin, transport]);
    useEffect(() => {
        const requestedSessionId = runSession ?? params.get("sessionId");
        let disposed = false;
        setLoading(true);
        setError(undefined);
        void transport
            .listRunTraces({
                includeTotal: true,
                ...(cursor ? { cursor } : {}),
                ...(requestedSessionId ? { sessionId: requestedSessionId } : {}),
                ...(!runSession && filter ? { sessionName: filter } : {}),
                ...(runSession ? {} : { groupBy: "session" as const }),
            })
            .then((result) => {
                if (!disposed) setPage(result);
            })
            .catch((failure: unknown) => {
                if (!disposed) {
                    setPage({ items: [] });
                    setError(
                        failure instanceof AssistantApiError
                            ? failure.message
                            : "读取失败，请稍后重试。",
                    );
                }
            })
            .finally(() => {
                if (!disposed) setLoading(false);
            });
        return () => {
            disposed = true;
        };
    }, [transport, isAdmin, cursor, filter, runSession, refresh, params]);

    /** 明确弹窗范围；切换或关闭直接卸载加载器，不能发布旧作用域响应。 */
    const openTrace = (kind: "session" | "run", run: RunTraceSummary) => {
        setScopeTitle(
            (run.sessionTitle || "未命名会话") +
                (kind === "session" ? " · 会话轨迹" : " · 单次执行轨迹"),
        );
        setScope({ kind, id: kind === "session" ? run.sessionId : run.id });
    };
    return (
        <PageContainer
            header={{
                title: "会话管理",
                subTitle: runSession
                    ? "执行记录：每条记录对应一次执行，审批恢复可能产生新的执行记录"
                    : isAdmin
                      ? "按会话查看轨迹与执行记录"
                      : "查看本人会话的轨迹与执行记录",
            }}
        >
            <main id="main-content" className="run-traces-page">
                {isAdmin && (
                    <TraceGovernancePanel
                        transport={transport}
                        onCleaned={() => setRefresh((value) => value + 1)}
                    />
                )}
                <ProCard>
                    <QueryTableToolbar
                        actions={
                            runSession && (
                                <Button
                                    type="primary"
                                    icon={<ArrowLeftOutlined />}
                                    onClick={() => {
                                        setCursors([undefined]);
                                        setPage({ items: [] });
                                        setRunSession(undefined);
                                    }}
                                >
                                    返回会话列表
                                </Button>
                            )
                        }
                        filters={
                            !runSession && (
                                <SearchInput
                                    style={{ width: "min(360px, 100%)" }}
                                    aria-label="按会话名称搜索"
                                    placeholder="输入会话名称"
                                    value={sessionName}
                                    onChange={(event) => setSessionName(event.target.value)}
                                    onSearch={(value) => {
                                        setCursors([undefined]);
                                        setFilter(value.trim());
                                        if (params.has("sessionId")) {
                                            const next = new URLSearchParams(params);
                                            next.delete("sessionId");
                                            setParams(next, { replace: true });
                                        }
                                        setRefresh((value) => value + 1);
                                    }}
                                />
                            )
                        }
                    />
                    {error && <OperationFeedback content={error} />}
                    <Table
                        rowKey={runSession ? "id" : "sessionId"}
                        loading={loading}
                        dataSource={page.items}
                        pagination={false}
                        scroll={{ x: 1200 }}
                        columns={[
                            ...(runSession
                                ? [
                                      {
                                          title: "执行 ID",
                                          dataIndex: "id",
                                          width: 300,
                                          render: (id: string) => (
                                              <Typography.Text
                                                  ellipsis
                                                  style={{ maxWidth: 285 }}
                                                  title={id}
                                              >
                                                  {id}
                                              </Typography.Text>
                                          ),
                                      },
                                      {
                                          title: "执行类型",
                                          key: "executionType",
                                          width: 90,
                                          render: (_: unknown, run: RunTraceSummary) =>
                                              run.resumedFromRunId ? "恢复执行" : "新请求",
                                      },
                                  ]
                                : []),
                            {
                                title: "会话",
                                key: "session",
                                width: 240,
                                render: (_: unknown, run: RunTraceSummary) => (
                                    <TraceSessionName run={run} />
                                ),
                            },
                            {
                                title: "用户",
                                dataIndex: "ownerId",
                                render: (id: string) => ownerNames[id] || "名称不可用",
                            },
                            {
                                title: runSession ? "模型版本" : "最近执行模型",
                                dataIndex: "modelConfigVersion",
                            },
                            {
                                title: runSession ? "状态" : "最近执行状态",
                                dataIndex: "status",
                                render: (status: string) => (
                                    <Tag
                                        color={
                                            status === "failed"
                                                ? "error"
                                                : status === "completed"
                                                  ? "success"
                                                  : "default"
                                        }
                                    >
                                        {statusLabels[status]}
                                    </Tag>
                                ),
                            },
                            {
                                title: runSession ? "开始时间" : "最近执行时间",
                                dataIndex: "createdAt",
                                render: (value: string) => new Date(value).toLocaleString(),
                            },
                            {
                                title: "操作",
                                key: "actions",
                                width: runSession ? 80 : 100,
                                fixed: "right" as const,
                                render: (_: unknown, run: RunTraceSummary) =>
                                    runSession ? (
                                        <Button
                                            size="small"
                                            color="primary"
                                            variant="text"
                                            icon={<ApartmentOutlined />}
                                            title="查看轨迹"
                                            aria-label="查看轨迹"
                                            disabled={run.sessionStatus === "deleted"}
                                            onClick={() => openTrace("run", run)}
                                        />
                                    ) : (
                                        <Space size={8}>
                                            <Button
                                                size="small"
                                                color="primary"
                                                variant="text"
                                                icon={<ApartmentOutlined />}
                                                title="会话轨迹"
                                                aria-label="会话轨迹"
                                                disabled={run.sessionStatus === "deleted"}
                                                onClick={() => openTrace("session", run)}
                                            />
                                            <Button
                                                size="small"
                                                type="text"
                                                icon={<UnorderedListOutlined />}
                                                title="执行记录"
                                                aria-label="执行记录"
                                                onClick={() => {
                                                    setCursors([undefined]);
                                                    setPage({ items: [] });
                                                    setRunSession(run.sessionId);
                                                }}
                                            />
                                        </Space>
                                    ),
                            },
                        ]}
                    />
                    <ListPagination
                        page={cursors.length}
                        total={loading ? undefined : page.total}
                        hasNext={!!page.nextCursor}
                        loading={loading}
                        onChange={(next) =>
                            setCursors((value) =>
                                next <= value.length
                                    ? value.slice(0, next)
                                    : [...value, page.nextCursor],
                            )
                        }
                    />
                </ProCard>
                <Modal
                    title={
                        <Space wrap>
                            {selectedScope ? scopeTitle : "运行轨迹"}
                            {isAdmin && scope?.kind === "run" && (
                                <CreateButton
                                    onClick={() =>
                                        void navigate(
                                            `/run-feedback?tab=cases&runId=${encodeURIComponent(scope.id)}`,
                                        )
                                    }
                                >
                                    创建评测用例
                                </CreateButton>
                            )}
                        </Space>
                    }
                    open={!!scope}
                    onCancel={() => {
                        setScope(undefined);
                        if (linkedRunId) {
                            const next = new URLSearchParams(params);
                            next.delete("runId");
                            setParams(next, { replace: true });
                        }
                        setRefresh((value) => value + 1);
                    }}
                    footer={
                        isAdmin && scope?.kind === "run" ? (
                            <TraceGovernancePanel
                                key={scope.id}
                                transport={transport}
                                runId={scope.id}
                            />
                        ) : null
                    }
                    width="100%"
                    style={{ top: 0, maxWidth: "100vw", margin: 0, paddingBottom: 0 }}
                    className="trajectory-modal"
                    destroyOnHidden
                    styles={{
                        // 直接覆盖 Modal 实际面板，避免动态主题样式重新带入圆角。
                        container: {
                            borderRadius: 0,
                        },
                        header: {
                            borderRadius: 0,
                        },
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
                    {scope && (
                        <TrajectoryScopeView
                            key={scope.kind + ":" + scope.id + ":" + String(isAdmin)}
                            scope={scope}
                            transport={transport}
                            isAdmin={isAdmin}
                        />
                    )}
                </Modal>
            </main>
        </PageContainer>
    );
}
