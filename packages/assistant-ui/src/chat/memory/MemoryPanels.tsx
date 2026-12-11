/** Web 与嵌入助手共享本人记忆管理及历史搜索。 */
import { HistoryOutlined, ProfileOutlined } from "@ant-design/icons";
import {
    Alert,
    Button,
    Input,
    List,
    Modal,
    Popconfirm,
    Select,
    Space,
    Spin,
    Switch,
    Typography,
} from "antd";
import { createContext, useContext, useEffect, useState } from "react";
import type {
    MemoryClient,
    MemoryEntry,
    MemoryHistoryPage,
    MemoryInput,
    MemorySettings,
} from "@assistant/contracts";

type Actions = {
    client: MemoryClient;
    open: (sessionId: string, messageId?: string) => void;
    quote: (content: string) => void;
};

export const MemoryActions = createContext<Actions | undefined>(undefined);

const categories = [
    { value: "expression", label: "表达习惯" },
    { value: "workflow", label: "工作方式" },
    { value: "project", label: "项目背景" },
    { value: "goal", label: "长期目标" },
] as const;

function HistoryRows({ items, actions }: { items: MemoryHistoryPage["items"]; actions: Actions }) {
    const [error, setError] = useState(false);
    const [busy, setBusy] = useState<string>();
    /** 点击时再次读取来源，失去权限时不填入草稿。 */
    async function act(id: string, quote: boolean) {
        setError(false);
        setBusy(id);
        try {
            const item = await actions.client.source(id);
            if (quote) actions.quote(item.content);
            else actions.open(item.sessionId, item.messageId);
        } catch {
            setError(true);
        } finally {
            setBusy(undefined);
        }
    }

    return (
        <Space orientation="vertical" style={{ width: "100%" }}>
            {error && <Alert type="error" showIcon title="原提问已不可访问，或读取失败。" />}
            <List
                dataSource={items}
                locale={{ emptyText: "没有可显示的历史提问" }}
                renderItem={(item) => (
                    <List.Item key={item.messageId}>
                        <Space
                            orientation="vertical"
                            size={4}
                            style={{ width: "100%", overflowWrap: "anywhere" }}
                        >
                            <Typography.Text type="secondary">
                                {new Date(item.createdAt).toLocaleString()}
                            </Typography.Text>
                            <Typography.Text>{item.excerpt}</Typography.Text>
                            <Space wrap>
                                <Button
                                    size="small"
                                    disabled={!!busy}
                                    onClick={() => void act(item.messageId, false)}
                                >
                                    打开原会话
                                </Button>
                                <Button
                                    size="small"
                                    disabled={!!busy}
                                    onClick={() => void act(item.messageId, true)}
                                >
                                    引用这个问题
                                </Button>
                            </Space>
                        </Space>
                    </List.Item>
                )}
            />
        </Space>
    );
}

export function MemoryHistoryCard({ ids }: { ids: string[] }) {
    const actions = useContext(MemoryActions);
    const client = actions?.client;
    const [items, setItems] = useState<MemoryHistoryPage["items"]>();
    const key = ids.join(",");
    useEffect(() => {
        if (!client) return;
        let active = true;
        void Promise.allSettled(
            key
                .split(",")
                .filter(Boolean)
                .map((id) => client.source(id)),
        ).then((results) => {
            if (active)
                setItems(
                    results.flatMap((result) =>
                        result.status === "fulfilled"
                            ? [{ ...result.value, excerpt: result.value.content.slice(0, 240) }]
                            : [],
                    ),
                );
        });
        return () => {
            active = false;
        };
    }, [client, key]);
    if (!actions) return null;
    if (!items) return <Spin size="small" />;
    return <HistoryRows items={items} actions={actions} />;
}

export function MemorySettingsPanel({
    client,
    onOpen,
}: {
    client: MemoryClient;
    onOpen?: ((id: string) => void) | undefined;
}) {
    const [entries, setEntries] = useState<MemoryEntry[]>();
    const [settings, setSettings] = useState<MemorySettings>();
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [draft, setDraft] = useState<MemoryInput & { id?: string }>();
    useEffect(() => {
        let active = true;
        void Promise.all([client.settings(), client.list()])
            .then(([value, list]) => {
                if (active) {
                    setSettings(value);
                    setEntries(list);
                }
            })
            .catch(() => {
                if (active) setError("无法加载本人记忆。");
            });
        return () => {
            active = false;
        };
    }, [client]);

    /** 写入成功后刷新条目，失败时保留用户的编辑内容。 */
    async function apply(operation: () => Promise<void>) {
        setBusy(true);
        setError(undefined);
        try {
            await operation();
        } catch {
            setError("操作未完成，请重试。");
        } finally {
            setBusy(false);
        }
    }

    return (
        <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
            <Typography.Text type="secondary">
                会话空闲后，助手会从你的新消息整理长期习惯和项目背景，供后续对话使用。
            </Typography.Text>
            {error && <Alert type="error" showIcon title={error} />}
            {settings &&
                (
                    [
                        ["learning", "自动学习"],
                        ["recall", "在回答中使用记忆"],
                    ] as const
                ).map(([key, label]) => (
                    <Space key={key}>
                        <Switch
                            aria-label={label}
                            checked={settings[key]}
                            disabled={busy}
                            onChange={(checked) =>
                                void apply(async () => {
                                    setSettings(
                                        await client.settings({ ...settings, [key]: checked }),
                                    );
                                })
                            }
                        />
                        {label}
                    </Space>
                ))}
            <Button
                type="primary"
                disabled={!entries || busy}
                onClick={() => setDraft({ category: "workflow", topic: "", content: "" })}
            >
                新增记忆
            </Button>
            {entries && (
                <List
                    dataSource={entries}
                    locale={{ emptyText: "还没有个人记忆" }}
                    renderItem={(entry) => (
                        <List.Item key={entry.id}>
                            <Space
                                orientation="vertical"
                                size={4}
                                style={{ width: "100%", overflowWrap: "anywhere" }}
                            >
                                <Typography.Text strong>{entry.topic}</Typography.Text>
                                <Typography.Text type="secondary">
                                    {
                                        categories.find((item) => item.value === entry.category)
                                            ?.label
                                    }
                                </Typography.Text>
                                <Typography.Text>{entry.content}</Typography.Text>
                                <Space wrap>
                                    {entry.sourceSessionId && onOpen && (
                                        <Button
                                            size="small"
                                            onClick={() => onOpen(entry.sourceSessionId!)}
                                        >
                                            打开来源
                                        </Button>
                                    )}
                                    <Button
                                        size="small"
                                        disabled={busy}
                                        onClick={() => setDraft(entry)}
                                    >
                                        编辑
                                    </Button>
                                    <Popconfirm
                                        title="删除这条记忆？"
                                        onConfirm={() =>
                                            void apply(async () => {
                                                await client.remove(entry.id);
                                                setEntries(await client.list());
                                            })
                                        }
                                    >
                                        <Button size="small" disabled={busy} danger>
                                            删除
                                        </Button>
                                    </Popconfirm>
                                </Space>
                            </Space>
                        </List.Item>
                    )}
                />
            )}
            {draft && (
                <Modal
                    title={draft.id ? "编辑记忆" : "新增记忆"}
                    open
                    confirmLoading={busy}
                    okText="保存"
                    cancelText="取消"
                    okButtonProps={{ disabled: !draft.topic.trim() || !draft.content.trim() }}
                    onCancel={() => !busy && setDraft(undefined)}
                    onOk={() =>
                        void apply(async () => {
                            const { category, topic, content, id } = draft;
                            await client.save({ category, topic, content }, id);
                            setEntries(await client.list());
                            setDraft(undefined);
                        })
                    }
                >
                    <Space orientation="vertical" style={{ width: "100%" }}>
                        {error && <Alert type="error" showIcon title={error} />}
                        <Select
                            aria-label="记忆类别"
                            style={{ width: "100%" }}
                            options={[...categories]}
                            value={draft.category}
                            onChange={(category) => setDraft({ ...draft, category })}
                        />
                        <Input
                            aria-label="主题"
                            placeholder="主题"
                            maxLength={80}
                            value={draft.topic}
                            onChange={(event) => setDraft({ ...draft, topic: event.target.value })}
                        />
                        <Input.TextArea
                            aria-label="记忆内容"
                            placeholder="记忆内容"
                            maxLength={400}
                            value={draft.content}
                            onChange={(event) =>
                                setDraft({ ...draft, content: event.target.value })
                            }
                        />
                    </Space>
                </Modal>
            )}
        </Space>
    );
}

export function MemoryToolbar() {
    const actions = useContext(MemoryActions);
    const [panel, setPanel] = useState<"settings" | "history">();
    const [query, setQuery] = useState("");
    const [resultQuery, setResultQuery] = useState("");
    const [page, setPage] = useState<MemoryHistoryPage>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    if (!actions) return null;
    const scoped = actions;

    async function search(value: string, cursor?: string) {
        if (!value.trim() || busy) return;
        setBusy(true);
        setError(false);
        try {
            const result = await scoped.client.search(value, cursor);
            setResultQuery(value);
            setPage((previous) =>
                cursor && previous
                    ? { ...result, items: [...previous.items, ...result.items] }
                    : result,
            );
        } catch {
            setError(true);
        } finally {
            setBusy(false);
        }
    }

    return (
        <>
            <Button
                type="text"
                title="搜索我的历史"
                aria-label="搜索我的历史"
                icon={<HistoryOutlined />}
                onClick={() => setPanel("history")}
            />
            <Button
                type="text"
                title="我的记忆"
                aria-label="我的记忆"
                icon={<ProfileOutlined />}
                onClick={() => setPanel("settings")}
            />
            <Modal
                open={!!panel}
                destroyOnHidden
                title={panel === "history" ? "搜索我的历史" : "我的记忆"}
                footer={null}
                onCancel={() => setPanel(undefined)}
            >
                {panel === "settings" && (
                    <MemorySettingsPanel
                        client={actions.client}
                        onOpen={(id) => {
                            setPanel(undefined);
                            actions.open(id);
                        }}
                    />
                )}
                {panel === "history" && (
                    <Space orientation="vertical" style={{ width: "100%" }}>
                        <Input.Search
                            aria-label="旧问题关键词"
                            placeholder="输入旧问题关键词"
                            value={query}
                            loading={busy}
                            enterButton="搜索"
                            onChange={(event) => setQuery(event.target.value)}
                            onSearch={(value) => void search(value)}
                        />
                        {error && <Alert type="error" showIcon title="历史搜索失败，请重试。" />}
                        {page && (
                            <HistoryRows
                                items={page.items}
                                actions={{
                                    ...actions,
                                    open: (id, messageId) => {
                                        setPanel(undefined);
                                        actions.open(id, messageId);
                                    },
                                    quote: (content) => {
                                        setPanel(undefined);
                                        actions.quote(content);
                                    },
                                }}
                            />
                        )}
                        {page?.nextCursor && (
                            <Button
                                disabled={busy}
                                onClick={() =>
                                    void search(resultQuery, page.nextCursor ?? undefined)
                                }
                            >
                                加载更多
                            </Button>
                        )}
                    </Space>
                )}
            </Modal>
        </>
    );
}
