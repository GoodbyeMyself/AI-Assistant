/** 按供应商组织模型配置与本地制品生命周期操作。 */
import { ApiOutlined, DownloadOutlined, EditOutlined, RightOutlined } from "@ant-design/icons";
import { Button, Collapse, Empty, Space, Spin, Switch, Tag } from "antd";
import { useState } from "react";
import type {
    ModelDto,
    ModelProviderChange,
    ModelProviderDto,
    ModelProvidersDto,
} from "@assistant/contracts";
import { CreateButton } from "../../components/CreateButton.js";
import { PaginatedTable } from "../../components/PaginatedTable.js";
import { RefreshButton } from "../../components/RefreshButton.js";
import { RowActionButton } from "../../components/RowActionButton.js";
import { TABLE_PAGINATION } from "../../config/pagination.js";

import { ModelProviderIcon } from "./ModelProviderIcon.js";

type Lifecycle = Pick<ModelProviderChange, "action" | "digest" | "id">;

/** 供应商卡片保留现有模型行的状态和图标操作。 */
export function ModelProviderOverview({
    items,
    providers,
    personal,
    loading,
    busy,
    togglingId,
    onToggleEnabled,
    onRefresh,
    onAdd,
    onEdit,
    onTest,
    onChange,
}: {
    items: ModelDto[];
    providers: ModelProvidersDto | undefined;
    personal: boolean;
    loading: boolean;
    busy: boolean;
    togglingId: string | undefined;
    onToggleEnabled: (model: ModelDto, enabled: boolean) => void;
    onRefresh: () => void;
    onAdd: (provider: ModelProviderDto) => void;
    onEdit: (model: ModelDto) => void;
    onTest: (model: ModelDto) => void;
    onChange: (action: Lifecycle, provider: ModelProviderDto) => void;
}) {
    const installed = providers?.installed ?? [];
    const [catalogExpanded, setCatalogExpanded] = useState<boolean>();
    const catalogOpen = catalogExpanded ?? installed.length === 0;
    // 服务端按版本降序返回制品，单个供应商卡片展示最新可用版本。
    const newest = new Map<string, ModelProviderDto>();
    for (const provider of providers?.available ?? []) {
        if (!newest.has(provider.id)) newest.set(provider.id, provider);
    }
    const newProviders = [...newest.values()].filter(
        (provider) => !installed.some(({ id }) => id === provider.id),
    );
    const unavailable = items.filter((model) => model.providerAvailable === false);
    /** 使用清单中的名称和地域，历史配置缺少清单时显示稳定标识。 */
    const table = (rows: ModelDto[], provider?: ModelProviderDto) => (
        <PaginatedTable<ModelDto>
            rowKey="id"
            dataSource={rows}
            pagination={rows.length > TABLE_PAGINATION.pageSize ? TABLE_PAGINATION : false}
            scroll={{ x: "max-content" }}
            columns={[
                { title: "显示名称", dataIndex: "name" },
                { title: "模型名称", dataIndex: "model" },
                ...(!provider ? [{ title: "供应商标识", dataIndex: "provider" }] : []),
                {
                    title: "地域",
                    render: (_, row) =>
                        provider?.regions.find((region) => region.id === row.region)?.label ??
                        row.region,
                },
                {
                    title: "状态",
                    render: (_, row) => (
                        <Space wrap>
                            {row.providerAvailable === false ? (
                                <Tag color="orange">不可用</Tag>
                            ) : (
                                <Tag color={row.enabled ? "green" : "default"}>
                                    {row.enabled ? "已启用" : "已停用"}
                                </Tag>
                            )}
                            {row.isDefault && <Tag color="blue">默认</Tag>}
                        </Space>
                    ),
                },
                {
                    title: "密钥",
                    render: (_, row) => (row.keyConfigured ? "已加密配置" : "未配置"),
                },
                { title: "配置版本", dataIndex: "version" },
                {
                    title: "操作",
                    width: 104,
                    align: "center",
                    render: (_, row) => (
                        <Space size={4}>
                            <RowActionButton
                                icon={<EditOutlined />}
                                label={`编辑模型 ${row.name}`}
                                disabled={busy || row.providerAvailable === false}
                                onClick={() => onEdit(row)}
                            />
                            <RowActionButton
                                icon={<ApiOutlined />}
                                label={`测试模型 ${row.name} 连接`}
                                disabled={busy || row.providerAvailable === false}
                                onClick={() => onTest(row)}
                            />
                        </Space>
                    ),
                },
                ...(provider
                    ? [
                          {
                              title: "启用",
                              width: 76,
                              align: "center" as const,
                              render: (_: unknown, row: ModelDto) => (
                                  <Switch
                                      size="small"
                                      aria-label={`启用模型 ${row.name}`}
                                      checked={row.enabled}
                                      loading={togglingId === row.id}
                                      disabled={busy}
                                      onChange={(enabled) => onToggleEnabled(row, enabled)}
                                  />
                              ),
                          },
                      ]
                    : []),
            ]}
        />
    );

    return (
        <Spin spinning={loading}>
            <div className="model-provider-overview">
                <section aria-labelledby="installed-model-providers">
                    <div className="model-provider-section-heading">
                        <h2 id="installed-model-providers">已安装供应商</h2>
                        <RefreshButton
                            label="刷新模型与供应商"
                            loading={busy}
                            onClick={onRefresh}
                        />
                    </div>
                    {installed.length === 0 && (
                        <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description={
                                personal ? "平台尚未安装模型供应商" : "从下方选择可安装的供应商"
                            }
                        />
                    )}
                    {installed.map((provider) => {
                        const models = items.filter(
                            (model) =>
                                model.provider === provider.id && model.providerAvailable !== false,
                        );
                        const upgrade = newest.get(provider.id);
                        return (
                            <article className="model-provider-card" key={provider.id}>
                                <header className="model-provider-card-heading">
                                    <div className="model-provider-identity">
                                        <ModelProviderIcon provider={provider} />
                                        <div>
                                            <h3>{provider.name}</h3>
                                            <Space size={6} wrap>
                                                <Tag>{provider.version}</Tag>
                                                {models.length ? (
                                                    <Tag color="blue">
                                                        已配置 · {models.length} 个模型
                                                    </Tag>
                                                ) : (
                                                    <Tag color="gold">待配置</Tag>
                                                )}
                                            </Space>
                                        </div>
                                    </div>
                                    <Space size={8} wrap>
                                        {!personal && upgrade && (
                                            <Button
                                                disabled={busy}
                                                onClick={() =>
                                                    onChange(
                                                        {
                                                            action: "upgrade",
                                                            id: provider.id,
                                                            digest: upgrade.digest,
                                                        },
                                                        upgrade,
                                                    )
                                                }
                                            >
                                                升级至 {upgrade.version}
                                            </Button>
                                        )}
                                        {!personal && (
                                            <Button
                                                type="text"
                                                danger
                                                disabled={busy}
                                                onClick={() =>
                                                    onChange(
                                                        {
                                                            action: "uninstall",
                                                            id: provider.id,
                                                            digest: provider.digest,
                                                        },
                                                        provider,
                                                    )
                                                }
                                            >
                                                卸载
                                            </Button>
                                        )}
                                        <CreateButton
                                            disabled={busy}
                                            onClick={() => onAdd(provider)}
                                        >
                                            {models.length ? "新增模型" : "配置 API"}
                                        </CreateButton>
                                    </Space>
                                </header>
                                {models.length > 0 && (
                                    <Collapse
                                        ghost
                                        defaultActiveKey={["models"]}
                                        items={[
                                            {
                                                key: "models",
                                                label: "模型列表",
                                                children: table(models, provider),
                                            },
                                        ]}
                                    />
                                )}
                            </article>
                        );
                    })}
                    {unavailable.length > 0 && (
                        <article className="model-provider-card">
                            <header className="model-provider-card-heading">
                                <div>
                                    <h3>不可用的模型</h3>
                                    <p>安装对应的供应商和地域后可继续使用已保存的配置。</p>
                                </div>
                            </header>
                            {table(unavailable)}
                        </article>
                    )}
                </section>
                {!personal && (
                    <section aria-labelledby="available-model-providers">
                        <h2
                            id="available-model-providers"
                            className="model-provider-catalog-heading"
                        >
                            <button
                                type="button"
                                aria-expanded={catalogOpen}
                                aria-controls="available-model-provider-catalog"
                                onClick={() => setCatalogExpanded(!catalogOpen)}
                            >
                                <RightOutlined aria-hidden="true" />
                                可安装供应商
                            </button>
                        </h2>
                        <div id="available-model-provider-catalog" hidden={!catalogOpen}>
                            <div className="model-provider-catalog">
                                {newProviders.map((provider) => (
                                    <article
                                        className="model-provider-card model-provider-package"
                                        key={provider.digest}
                                    >
                                        <div>
                                            <div className="model-provider-identity">
                                                <ModelProviderIcon provider={provider} />
                                                <div>
                                                    <h3>{provider.name}</h3>
                                                    <Tag>{provider.version}</Tag>
                                                </div>
                                            </div>
                                            <p>
                                                {provider.regions
                                                    .map(({ label }) => label)
                                                    .join("、")}
                                            </p>
                                        </div>
                                        <Button
                                            type="primary"
                                            icon={<DownloadOutlined />}
                                            disabled={busy}
                                            onClick={() =>
                                                onChange(
                                                    {
                                                        action: "install",
                                                        id: provider.id,
                                                        digest: provider.digest,
                                                    },
                                                    provider,
                                                )
                                            }
                                        >
                                            安装插件
                                        </Button>
                                    </article>
                                ))}
                            </div>
                            {newProviders.length === 0 && (
                                <p className="model-provider-empty">
                                    当前目录没有新的可安装供应商。
                                </p>
                            )}
                        </div>
                    </section>
                )}
            </div>
        </Spin>
    );
}
