/** 按配置状态展示供应商、紧凑模型行与可安装制品。 */
import {
    ApiOutlined,
    EditOutlined,
    InfoCircleOutlined,
    KeyOutlined,
    MoreOutlined,
    PlusCircleFilled,
    PlusOutlined,
    RightOutlined,
    SettingOutlined,
    SlidersOutlined,
} from "@ant-design/icons";
import { Button, Dropdown, Modal, Space, Spin, Switch, Tag, type MenuProps } from "antd";
import { useId, useState } from "react";
import type {
    ModelDto,
    ModelProviderChange,
    ModelProviderDto,
    ModelProviderCredentialDto,
    ModelProviderRecommendationDto,
    ModelProvidersDto,
} from "@assistant/contracts";
import { ListPagination } from "../../components/ListPagination.js";
import { RefreshButton } from "../../components/RefreshButton.js";
import { RowActionButton } from "../../components/RowActionButton.js";
import { PAGE_SIZE } from "../../config/pagination.js";
import { ModelProviderIcon } from "./ModelProviderIcon.js";

type PresetRow = { preset: ModelProviderRecommendationDto; region: string; canEnable: boolean };

type Lifecycle = Pick<ModelProviderChange, "action" | "digest" | "id">;

interface ModelRowActions {
    busy: boolean;
    togglingId: string | undefined;
    onToggleEnabled: (model: ModelDto, enabled: boolean) => void;
    onActivatePreset: (
        provider: ModelProviderDto,
        model: ModelProviderRecommendationDto,
        region: string,
    ) => void;
    onEdit: (model: ModelDto) => void;
    onTest: (model: ModelDto) => void;
}

interface ProviderCardProps {
    provider: ModelProviderDto;
    models: ModelDto[];
    credentials: ModelProviderCredentialDto[];
    onCredential: (provider: ModelProviderDto) => void;
    upgrade: ModelProviderDto | undefined;
    personal: boolean;
    actions: ModelRowActions;
    onAdd: (provider: ModelProviderDto) => void;
    onChange: (action: Lifecycle, provider: ModelProviderDto) => void;
}

/** 保持预设模型与已配置模型的标识和能力标签一致。 */
function ModelRowIdentity({
    provider,
    name,
    id,
    capabilities,
}: {
    provider: ModelProviderDto | undefined;
    name: string;
    id: string;
    capabilities: ModelProviderRecommendationDto["capabilities"] | undefined;
}) {
    return (
        <div className="model-provider-model-name">
            {provider && <ModelProviderIcon provider={provider} />}
            <strong>{name}</strong>
            {name !== id && <span className="model-provider-model-id">{id}</span>}
            {capabilities?.map((capability) => (
                <span className="model-provider-model-capability" key={capability}>
                    {capability === "chat" ? "对话" : "工具调用"}
                </span>
            ))}
        </div>
    );
}

/** 用分页限制展开高度，保留模型配置、密钥状态及原操作。 */
function ModelRows({
    models,
    presets = [],
    provider,
    actions,
}: {
    models: ModelDto[];
    presets?: PresetRow[];
    provider?: ModelProviderDto;
    actions: ModelRowActions;
}) {
    const [requestedPage, setRequestedPage] = useState(1);
    const rows = [...models, ...presets];
    const page = Math.min(requestedPage, Math.max(1, Math.ceil(rows.length / PAGE_SIZE)));
    const visible = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    return (
        <div className="model-provider-models">
            <ul
                className="model-provider-model-rows"
                aria-label={provider ? `${provider.name} 的模型` : "不可用的模型"}
            >
                {visible.map((model) => {
                    if ("preset" in model) {
                        const id = [provider?.id, model.region, model.preset.id].join(":");
                        return (
                            <li className="model-provider-model-row" key={id}>
                                <div className="model-provider-model-content">
                                    <ModelRowIdentity
                                        provider={provider}
                                        name={model.preset.label}
                                        id={model.preset.id}
                                        capabilities={model.preset.capabilities}
                                    />
                                    <div className="model-provider-model-meta">
                                        <span>
                                            {provider?.regions.find(({ id }) => id === model.region)
                                                ?.label ?? model.region}
                                        </span>
                                        {!model.canEnable && <span>待配置 API 密钥</span>}
                                    </div>
                                </div>
                                <Space className="model-provider-model-actions">
                                    <Switch
                                        size="small"
                                        checked={false}
                                        loading={actions.togglingId === id}
                                        aria-label={`启用模型 ${model.preset.label}`}
                                        disabled={actions.busy || !model.canEnable}
                                        onChange={() => {
                                            if (provider)
                                                actions.onActivatePreset(
                                                    provider,
                                                    model.preset,
                                                    model.region,
                                                );
                                        }}
                                    />
                                </Space>
                            </li>
                        );
                    }
                    const region = provider?.regions.find(({ id }) => id === model.region)?.label;
                    const preset = provider?.models?.find(
                        ({ id, regionIds }) =>
                            id === model.model && regionIds.includes(model.region),
                    );
                    return (
                        <li className="model-provider-model-row" key={model.id}>
                            <div className="model-provider-model-content">
                                <ModelRowIdentity
                                    provider={provider}
                                    name={model.name}
                                    id={model.model}
                                    capabilities={preset?.capabilities}
                                />
                                <div className="model-provider-model-meta">
                                    {!provider && <span>{model.provider}</span>}
                                    <span>{region ?? model.region}</span>
                                    <span>{model.keyConfigured ? "已加密配置" : "未配置密钥"}</span>
                                    <span title="配置版本">v{model.version}</span>
                                    {model.isDefault && <Tag color="blue">默认</Tag>}
                                    {!provider && <Tag color="orange">不可用</Tag>}
                                </div>
                            </div>
                            {provider && (
                                <Space size={3} className="model-provider-model-actions">
                                    <RowActionButton
                                        size="small"
                                        icon={<EditOutlined />}
                                        label={`编辑模型 ${model.name}`}
                                        disabled={actions.busy}
                                        onClick={() => actions.onEdit(model)}
                                    />
                                    <RowActionButton
                                        size="small"
                                        icon={<ApiOutlined />}
                                        label={`测试模型 ${model.name} 连接`}
                                        disabled={actions.busy}
                                        onClick={() => actions.onTest(model)}
                                    />
                                    <Switch
                                        size="small"
                                        aria-label={`启用模型 ${model.name}`}
                                        checked={model.enabled}
                                        loading={actions.togglingId === model.id}
                                        disabled={actions.busy}
                                        onChange={(enabled) =>
                                            actions.onToggleEnabled(model, enabled)
                                        }
                                    />
                                </Space>
                            )}
                        </li>
                    );
                })}
            </ul>
            {rows.length > PAGE_SIZE && (
                <ListPagination
                    page={page}
                    hasNext={page * PAGE_SIZE < rows.length}
                    total={rows.length}
                    loading={actions.busy}
                    onChange={setRequestedPage}
                />
            )}
        </div>
    );
}

/** 已安装卡片将凭据提示、插件管理与模型行分区展示。 */
function InstalledProviderCard({
    provider,
    models,
    credentials,
    onCredential,
    upgrade,
    personal,
    actions,
    onAdd,
    onChange,
}: ProviderCardProps) {
    const [expanded, setExpanded] = useState(false);
    const contentId = useId();
    const configured = models.length > 0 || credentials.length > 0;
    const credentialRegions = new Set(credentials.map(({ region }) => region));
    // 已配置的 API 模型和地域替代同位置的预设，避免出现两个启停开关。
    const presets = (provider.models ?? []).flatMap((preset) => {
        const regions = preset.regionIds.filter((item) => credentialRegions.has(item));
        const candidates = regions.length ? regions : preset.regionIds.slice(0, 1);
        return candidates
            .filter(
                (region) =>
                    !models.some((item) => item.model === preset.id && item.region === region),
            )
            .map((region) => ({ preset, region, canEnable: credentialRegions.has(region) }));
    });
    const rowCount = models.length + presets.length;
    const menu: MenuProps["items"] = [];
    if (upgrade) {
        menu.push({
            key: "upgrade",
            label: `升级至 ${upgrade.version}`,
            onClick: () =>
                onChange({ action: "upgrade", id: provider.id, digest: upgrade.digest }, upgrade),
        });
    }
    menu.push({
        key: "uninstall",
        label: "卸载",
        danger: true,
        onClick: () =>
            onChange({ action: "uninstall", id: provider.id, digest: provider.digest }, provider),
    });

    return (
        <article
            className={`model-provider-card model-provider-installed${configured ? "" : " model-provider-pending"}`}
        >
            <header className="model-provider-card-heading">
                <div className="model-provider-identity">
                    <ModelProviderIcon provider={provider} />
                    <div>
                        <div className="model-provider-name">
                            <h3>{provider.name}</h3>
                            <Tag>{provider.version}</Tag>
                            {!personal && (
                                <Dropdown menu={{ items: menu }} trigger={["click"]}>
                                    <Button
                                        type="text"
                                        size="small"
                                        icon={<MoreOutlined />}
                                        disabled={actions.busy}
                                        aria-label={`管理供应商 ${provider.name}`}
                                    />
                                </Dropdown>
                            )}
                        </div>
                        <p>{provider.regions.map(({ label }) => label).join("、")}</p>
                    </div>
                </div>
                <div
                    className={
                        configured
                            ? "model-provider-credential-actions"
                            : "model-provider-credential-panel"
                    }
                >
                    {!configured && <span>需要配置 API Key</span>}
                    {credentials.length > 0 && (
                        <span className="model-provider-credential">
                            <KeyOutlined aria-hidden="true" />
                            {credentials.length} 个地域已配置密钥
                        </span>
                    )}
                    <Button
                        type="primary"
                        size="small"
                        icon={
                            configured ? (
                                <PlusOutlined aria-hidden="true" />
                            ) : (
                                <SlidersOutlined aria-hidden="true" />
                            )
                        }
                        disabled={actions.busy}
                        onClick={() => onCredential(provider)}
                    >
                        添加 API 密钥
                    </Button>
                </div>
            </header>
            <div className={expanded && rowCount > 0 ? "model-provider-model-panel" : undefined}>
                <div className="model-provider-card-controls">
                    {rowCount > 0 ? (
                        <button
                            className="model-provider-disclosure"
                            type="button"
                            aria-expanded={expanded}
                            aria-controls={contentId}
                            onClick={() => setExpanded(!expanded)}
                        >
                            {rowCount} 个模型
                            <RightOutlined aria-hidden="true" />
                        </button>
                    ) : (
                        <span className="model-provider-configure-hint">
                            <InfoCircleOutlined aria-hidden="true" />
                            {credentials.length ? "可手动添加模型。" : "请先添加 API 密钥。"}
                        </span>
                    )}
                    <Button
                        className="model-provider-add-model"
                        type="text"
                        size="small"
                        icon={<PlusCircleFilled aria-hidden="true" />}
                        disabled={actions.busy || credentials.length === 0}
                        onClick={() => onAdd(provider)}
                    >
                        添加模型
                    </Button>
                </div>
                {rowCount > 0 && (
                    <div id={contentId} hidden={!expanded}>
                        <ModelRows
                            models={models}
                            presets={presets}
                            provider={provider}
                            actions={actions}
                        />
                    </div>
                )}
            </div>
        </article>
    );
}

/** 管理页按已配置、待配置与可安装状态展示供应商。 */
export function ModelProviderOverview({
    items,
    providers,
    personal,
    loading,
    credentials,
    onCredential,
    onRefresh,
    onConfigureDefault,
    onAdd,
    onChange,
    ...actions
}: ModelRowActions & {
    items: ModelDto[];
    providers: ModelProvidersDto | undefined;
    personal: boolean;
    loading: boolean;
    credentials: ModelProviderCredentialDto[];
    onCredential: (provider: ModelProviderDto) => void;
    onRefresh: () => void;
    onConfigureDefault: () => void;
    onAdd: (provider: ModelProviderDto) => void;
    onChange: (action: Lifecycle, provider: ModelProviderDto) => void;
}) {
    const installed = providers?.installed ?? [];
    const [catalogExpanded, setCatalogExpanded] = useState<boolean>();
    const [packageDetails, setPackageDetails] = useState<ModelProviderDto>();
    const catalogOpen = catalogExpanded ?? installed.length === 0;
    // 服务端按版本降序返回制品，单个供应商卡片展示最新可用版本。
    const newest = new Map<string, ModelProviderDto>();
    for (const provider of providers?.available ?? []) {
        if (!newest.has(provider.id)) newest.set(provider.id, provider);
    }
    const installedCards = installed.map((provider) => ({
        provider,
        providerCredentials: credentials.filter((item) => item.provider === provider.id),
        models: items.filter(
            (model) => model.provider === provider.id && model.providerAvailable !== false,
        ),
    }));
    const configured = installedCards.filter(
        ({ models, providerCredentials }) => models.length > 0 || providerCredentials.length > 0,
    );
    const pending = installedCards.filter(
        ({ models, providerCredentials }) =>
            models.length === 0 && providerCredentials.length === 0,
    );
    const newProviders = [...newest.values()].filter(
        (provider) => !installed.some(({ id }) => id === provider.id),
    );
    const unavailable = items.filter((model) => model.providerAvailable === false);

    /** 将同一供应商的动作继续交给原管理流程。 */
    const renderInstalled = ({
        provider,
        models,
        providerCredentials,
    }: (typeof installedCards)[number]) => (
        <InstalledProviderCard
            key={provider.id}
            provider={provider}
            models={models}
            credentials={providerCredentials}
            onCredential={onCredential}
            upgrade={newest.get(provider.id)}
            personal={personal}
            actions={actions}
            onAdd={onAdd}
            onChange={onChange}
        />
    );

    return (
        <Spin spinning={loading}>
            <div className="model-provider-overview">
                <section aria-labelledby="installed-model-providers">
                    <div className="model-provider-section-heading">
                        <h2 id="installed-model-providers">已安装供应商</h2>
                        <Space size={8} wrap>
                            <Button
                                icon={<SettingOutlined />}
                                disabled={loading || actions.busy}
                                onClick={onConfigureDefault}
                            >
                                默认模型设置
                            </Button>
                            <RefreshButton
                                label="刷新模型与供应商"
                                loading={actions.busy}
                                onClick={onRefresh}
                            />
                        </Space>
                    </div>
                    {installed.length === 0 && (
                        <p className="model-provider-empty">
                            {personal ? "平台尚未安装模型供应商。" : "从下方选择可安装的供应商。"}
                        </p>
                    )}
                    {configured.map(renderInstalled)}
                    {pending.length > 0 && (
                        <section
                            aria-labelledby="pending-model-providers"
                            className="model-provider-pending-group"
                        >
                            <h3 id="pending-model-providers">待配置</h3>
                            {pending.map(renderInstalled)}
                        </section>
                    )}
                    {unavailable.length > 0 && (
                        <article className="model-provider-card model-provider-installed model-provider-pending">
                            <header className="model-provider-card-heading">
                                <div>
                                    <h3>不可用的模型</h3>
                                    <p>安装对应的供应商和地域后可继续使用已保存的配置。</p>
                                </div>
                            </header>
                            <ModelRows models={unavailable} actions={actions} />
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
                                className="model-provider-disclosure"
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
                                        <div className="model-provider-identity">
                                            <ModelProviderIcon provider={provider} />
                                            <div className="model-provider-name">
                                                <h3>{provider.name}</h3>
                                                <Tag>{provider.version}</Tag>
                                            </div>
                                        </div>
                                        <p className="model-provider-package-description">
                                            {provider.description ??
                                                provider.regions
                                                    .map(({ label }) => label)
                                                    .join("、")}
                                        </p>
                                        <div className="model-provider-package-actions">
                                            <Button
                                                type="primary"
                                                autoInsertSpace={false}
                                                disabled={actions.busy}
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
                                                安装
                                            </Button>
                                            <Button
                                                autoInsertSpace={false}
                                                onClick={() => setPackageDetails(provider)}
                                            >
                                                详情
                                            </Button>
                                        </div>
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
            <Modal
                title="供应商详情"
                open={packageDetails !== undefined}
                centered
                footer={null}
                onCancel={() => setPackageDetails(undefined)}
            >
                {packageDetails && (
                    <div className="model-package-details">
                        <div className="model-provider-identity">
                            <ModelProviderIcon provider={packageDetails} />
                            <strong>{packageDetails.name}</strong>
                            <Tag>{packageDetails.version}</Tag>
                        </div>
                        {packageDetails.description && <p>{packageDetails.description}</p>}
                        <section>
                            <h3>服务地域与 API 地址</h3>
                            <ul>
                                {packageDetails.regions.map(({ id, label, baseURL }) => (
                                    <li key={id}>
                                        {label} · {baseURL}
                                    </li>
                                ))}
                            </ul>
                        </section>
                        {!!packageDetails.models?.length && (
                            <section>
                                <h3>预设模型</h3>
                                <ul>
                                    {packageDetails.models.map(({ id, label }) => (
                                        <li key={id}>
                                            {label} · <code>{id}</code>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}
                    </div>
                )}
            </Modal>
        </Spin>
    );
}
