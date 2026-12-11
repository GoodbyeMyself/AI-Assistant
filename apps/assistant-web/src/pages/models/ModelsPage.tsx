/** 个人与平台模型配置的列表、编辑、连通性测试与默认模型设置。 */

import { IconFont, OperationFeedback } from "@assistant/assistant-ui";
import { useOperationMessage } from "../../components/useOperationMessage.js";
import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { PageContainer } from "@ant-design/pro-components";
import { Alert, AutoComplete, Collapse, Form, Input, Modal, Select, Space, Tag } from "antd";
import { useEffect, useState } from "react";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import type {
    ModelConfigurationDto,
    ModelDto,
    ModelInput,
    ModelProviderChange,
    ModelProviderCredentialInput,
    ModelProviderDto,
    ModelProvidersDto,
} from "@assistant/contracts";

import { ModelProviderIcon } from "./ModelProviderIcon.js";
import { ModelProviderOverview } from "./ModelProviderOverview.js";
import { IntegrationLoading } from "../platform-extensions/IntegrationLoading.js";
import "./models.css";

/** 将 AssistantApiError 转为页面可读文案，其余错误用通用提示。 */
const errorMessage = (error: unknown) =>
    error instanceof AssistantApiError ? error.message : "操作失败，请刷新后重试。";
const owners = new WeakMap<AssistantApiTransport, number>();
let ownerId = 0;

/** 将模型的可写元数据映射回原编辑契约，省略服务端保管的密钥。 */
function editInput(model: ModelDto, revision: number): ModelInput {
    const {
        id,
        name,
        provider,
        region,
        enabled,
        isDefault,
        maxTokens,
        temperature,
        autoCompactTokenLimit,
    } = model;
    return {
        id,
        name,
        provider,
        region,
        enabled,
        isDefault,
        maxTokens,
        temperature,
        autoCompactTokenLimit,
        model: model.model,
        revision,
    };
}

/** 为新模型生成符合当前作用域要求的标识；同名模型可使用独立密钥。 */
function nextModelId(model: string, items: ModelDto[], maxLength: number) {
    const base =
        model
            .toLowerCase()
            .replace(/[^a-z0-9._-]+/g, "-")
            .replace(/^[^a-z0-9]+/, "") || "model";
    const used = new Set(items.map(({ id }) => id));
    let id = base.slice(0, maxLength);
    for (let index = 2; used.has(id); index += 1) {
        const suffix = `-${index}`;
        id = base.slice(0, maxLength - suffix.length) + suffix;
    }
    return id;
}

/** 按系统配置页选定的范围渲染模型内容，不再创建第二层页签。 */
export function ModelsPage({
    transport,
    scope,
}: {
    transport: AssistantApiTransport;
    scope: "personal" | "platform" | "shared";
}) {
    if (!owners.has(transport)) owners.set(transport, ++ownerId);
    if (scope === "shared") return <SharedModels transport={transport} />;

    return (
        <ModelManager
            key={String(owners.get(transport)) + ":" + scope}
            transport={transport}
            personal={scope === "personal"}
        />
    );
}

/** 只读展示 scope 非 personal 的平台共享模型，供普通用户聊天选用。 */
function SharedModels({ transport }: { transport: AssistantApiTransport }) {
    const [items, setItems] = useState<ModelDto[]>();
    const [error, setError] = useState<string>();
    useEffect(() => {
        let active = true;
        void transport
            .listModels()
            .then((result) => {
                if (active) setItems(result.items.filter((model) => model.scope !== "personal"));
            })
            .catch((reason: unknown) => {
                if (active) setError(errorMessage(reason));
            });
        return () => {
            active = false;
        };
    }, [transport]);

    if (!items && !error) {
        return <IntegrationLoading label="正在加载平台共享模型" />;
    }

    return (
        <PageContainer
            header={{ title: false, subTitle: "可在聊天中使用；配置和密钥由平台管理员维护。" }}
        >
            {error && <OperationFeedback content={error} />}
            <Table<ModelDto>
                rowKey="id"
                dataSource={items ?? []}
                columns={[
                    { title: "模型", dataIndex: "name" },
                    { title: "供应商模型名称", dataIndex: "model" },
                    { title: "来源", render: () => <Tag color="blue">平台共享</Tag> },
                ]}
            />
        </PageContainer>
    );
}

/** 编辑指定 scope 的模型列表：拉配置、弹窗表单、保存 revision 与连通性测试。 */
function ModelManager({
    transport,
    personal,
}: {
    transport: AssistantApiTransport;
    personal: boolean;
}) {
    const scope = personal ? "personal" : "platform";
    const [configuration, setConfiguration] = useState<ModelConfigurationDto>();
    const [providers, setProviders] = useState<ModelProvidersDto>();
    const [pendingChange, setPendingChange] = useState<{
        input: ModelProviderChange;
        provider: ModelProviderDto;
    }>();
    const [modalError, setModalError] = useState<string>();
    const [error, setError] = useState<string>();
    const [setNotice, noticeContext] = useOperationMessage();
    const [busy, setBusy] = useState(false);
    const [togglingId, setTogglingId] = useState<string>();
    const [pendingDisable, setPendingDisable] = useState<ModelDto>();
    const [editing, setEditing] = useState<ModelDto | "new">();
    const [credentialProvider, setCredentialProvider] = useState<ModelProviderDto>();
    const [credentialForm] =
        Form.useForm<Omit<ModelProviderCredentialInput, "provider" | "revision">>();
    const credentialRegion = Form.useWatch("region", credentialForm);
    const [defaultOpen, setDefaultOpen] = useState(false);
    const [defaultId, setDefaultId] = useState<string>();
    const [form] = Form.useForm<ModelInput>();
    const providerId = Form.useWatch("provider", form);
    const provider = providers?.installed.find(({ id }) => id === providerId);
    const regionId = Form.useWatch("region", form);
    const credentials = configuration?.credentials ?? [];
    const credentialRegions = credentials
        .filter((item) => item.provider === providerId)
        .map(({ region }) => region);
    const modelRegions =
        provider?.regions.filter(({ id }) => editing !== "new" || credentialRegions.includes(id)) ??
        [];
    const modelOptions = (provider?.models ?? [])
        .filter(({ regionIds }) => regionId !== undefined && regionIds.includes(regionId))
        .map(({ id, label, capabilities }) => ({
            value: id,
            label: [
                label,
                id,
                ...capabilities.map((item) => (item === "chat" ? "对话" : "工具调用")),
            ].join(" · "),
        }));
    const enabledModels =
        configuration?.items.filter((item) => item.enabled && item.providerAvailable !== false) ??
        [];
    const currentDefault = enabledModels.find(({ isDefault }) => isDefault);
    useEffect(() => {
        let disposed = false;
        void Promise.all([transport.getModelConfiguration(scope), transport.getModelProviders()])
            .then(([data, catalog]) => {
                if (disposed) return;
                setConfiguration(data);
                setProviders(catalog);
            })
            .catch((e: unknown) => {
                if (!disposed) setError(errorMessage(e));
            });
        return () => {
            disposed = true;
        };
    }, [transport, scope]);

    /** 手动刷新配置 revision 与列表，保存/测试失败后可重试。 */
    const refresh = async () => {
        setBusy(true);
        setError(undefined);
        try {
            const [data, catalog] = await Promise.all([
                transport.getModelConfiguration(scope),
                transport.getModelProviders(),
            ]);
            setConfiguration(data);
            setProviders(catalog);
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setBusy(false);
        }
    };

    /** 打开密钥表单，预填当前供应商及模型参数。 */
    const open = (model: ModelDto | "new", selected?: ModelProviderDto) => {
        setModalError(undefined);
        setEditing(model);
        form.resetFields();
        form.setFieldsValue(
            model === "new"
                ? {
                      ...(selected
                          ? {
                                provider: selected.id,
                                region:
                                    credentials.find((item) => item.provider === selected.id)
                                        ?.region ?? selected.regions[0]!.id,
                            }
                          : {}),
                  }
                : { ...model },
        );
    };

    /** 将已签名清单条目或手动输入保存为同一种模型配置。 */
    const saveNewModel = async (
        selectedProvider: string,
        region: string,
        model: string,
        name: string,
    ) => {
        if (!configuration) return;
        const input: ModelInput = {
            id: nextModelId(model, configuration.items, personal ? 37 : 64),
            name: name || model.slice(0, 80),
            provider: selectedProvider,
            region,
            model,
            enabled: true,
            isDefault: !configuration.items.some((item) => item.isDefault),
            maxTokens: 2048,
            temperature: 0,
            revision: configuration.revision,
        };
        setConfiguration(await transport.saveModel(input, false, scope));
    };

    /** 首次启用清单模型时，绑定当前作用域的供应商地域密钥。 */
    const activatePreset = async (
        selected: ModelProviderDto,
        model: { id: string; label: string },
        region: string,
    ) => {
        if (busy) return;
        setBusy(true);
        setTogglingId([selected.id, region, model.id].join(":"));
        setError(undefined);
        setNotice(undefined);
        try {
            await saveNewModel(selected.id, region, model.id, model.label);
            setNotice({ ok: true, message: "模型已启用。" });
        } catch (cause) {
            setError(errorMessage(cause));
        } finally {
            setTogglingId(undefined);
            setBusy(false);
        }
    };

    /** 打开独立的供应商凭据编辑弹窗。 */
    const openCredential = (selected: ModelProviderDto) => {
        setCredentialProvider(selected);
        setModalError(undefined);
        credentialForm.resetFields();
        const region = selected.regions[0]!.id;
        credentialForm.setFieldsValue({
            region,
            name:
                credentials.find((item) => item.provider === selected.id && item.region === region)
                    ?.name ?? "",
        });
    };

    /** 只保存凭据，更新同作用域的模型与凭据快照。 */
    const saveCredential = async (
        values: Omit<ModelProviderCredentialInput, "provider" | "revision">,
    ) => {
        if (!credentialProvider || !configuration || busy) return;
        setBusy(true);
        setModalError(undefined);
        setNotice(undefined);
        try {
            setConfiguration(
                await transport.saveModelProviderCredential(
                    {
                        ...values,
                        name: values.name?.trim() ?? "",
                        provider: credentialProvider.id,
                        revision: configuration.revision,
                    },
                    scope,
                ),
            );
            credentialForm.resetFields();
            setCredentialProvider(undefined);
            setNotice({ ok: true, message: "API 密钥已保存。" });
        } catch (cause) {
            setModalError(errorMessage(cause));
        } finally {
            setBusy(false);
        }
    };

    /** 新增模型复用供应商密钥；编辑保留原标识、启用状态及调用参数。 */
    const save = async (values: ModelInput) => {
        if (!configuration || !editing || busy) return;
        setBusy(true);
        setModalError(undefined);
        setNotice(undefined);
        try {
            const model = values.model.trim();
            const recommendedLabel = provider?.models?.find(
                (item) => item.id === model && item.regionIds.includes(values.region),
            )?.label;
            const name = values.name?.trim() || recommendedLabel || model.slice(0, 80);
            if (editing === "new") {
                await saveNewModel(values.provider, values.region, model, name);
            } else {
                const input: ModelInput = {
                    ...editInput(editing, configuration.revision),
                    provider: values.provider,
                    region: values.region,
                    name,
                    model,
                    ...(values.apiKey?.trim() ? { apiKey: values.apiKey.trim() } : {}),
                };
                setConfiguration(await transport.saveModel(input, true, scope));
            }
            form.resetFields();
            setEditing(undefined);
            setNotice({ ok: true, message: "模型配置已保存。" });
        } catch (cause) {
            setModalError(errorMessage(cause));
        } finally {
            setBusy(false);
        }
    };

    /** 从当前作用域的启用模型中选择默认项。 */
    const openDefault = () => {
        if (!configuration || busy) return;
        setModalError(undefined);
        setDefaultId(currentDefault?.id);
        setDefaultOpen(true);
    };

    /** 使用模型编辑的修订校验和服务端默认唯一性约束。 */
    const saveDefault = async () => {
        const model = enabledModels.find(({ id }) => id === defaultId);
        if (!configuration || !model || model.isDefault || busy) return;
        setBusy(true);
        setModalError(undefined);
        setNotice(undefined);
        try {
            const input = { ...editInput(model, configuration.revision), isDefault: true };
            setConfiguration(await transport.saveModel(input, true, scope));
            setDefaultOpen(false);
            setNotice({ ok: true, message: "默认模型已更新。" });
        } catch (cause) {
            setModalError(errorMessage(cause));
        } finally {
            setBusy(false);
        }
    };

    /** 提交确认过的供应商制品或卸载请求，随后从服务端重新加载。 */
    const applyChange = async () => {
        if (!pendingChange || busy) return;
        setBusy(true);
        setModalError(undefined);
        setNotice(undefined);
        try {
            await transport.changeModelProvider(pendingChange.input);
            setPendingChange(undefined);
            await refresh();
        } catch (cause) {
            setModalError(errorMessage(cause));
        } finally {
            setBusy(false);
        }
    };

    /** 沿用模型编辑契约，仅改变启用状态及停用时的默认标记。 */
    const updateEnabled = async (model: ModelDto, enabled: boolean) => {
        if (!configuration || busy) return;
        setBusy(true);
        setTogglingId(model.id);
        setError(undefined);
        setModalError(undefined);
        setNotice(undefined);
        try {
            const input = {
                ...editInput(model, configuration.revision),
                enabled,
                isDefault: enabled && model.isDefault,
            };
            setConfiguration(await transport.saveModel(input, true, scope));
            setPendingDisable(undefined);
            setNotice({ ok: true, message: enabled ? "模型已启用。" : "模型已停用。" });
        } catch (cause) {
            if (pendingDisable) setModalError(errorMessage(cause));
            else setError(errorMessage(cause));
        } finally {
            setTogglingId(undefined);
            setBusy(false);
        }
    };

    /** 停用默认模型前确认取消默认标记。 */
    const requestEnabled = (model: ModelDto, enabled: boolean) => {
        if (busy) return;
        if (!enabled && model.isDefault) {
            setModalError(undefined);
            setPendingDisable(model);
        } else {
            void updateEnabled(model, enabled);
        }
    };

    /** 用当前 configuration revision 向服务端探测模型与工具调用能力。 */
    const test = async (model: ModelDto) => {
        if (!configuration) return;
        setBusy(true);
        setError(undefined);
        setNotice(undefined);
        try {
            setNotice(await transport.testModel(model.id, configuration.revision, scope));
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setBusy(false);
        }
    };
    if (!configuration && !error) {
        return <IntegrationLoading label="正在加载模型供应商" />;
    }

    return (
        <PageContainer
            header={{
                title: false,
                subTitle: personal
                    ? "使用你自己的 API Key，配置仅本人可见。个人默认只影响自己的新会话，平台额度限制仍然生效。"
                    : undefined,
            }}
        >
            {noticeContext}
            <main id="main-content">
                <OperationFeedback content={error} />
                <Space vertical size="middle" style={{ width: "100%" }}>
                    <ModelProviderOverview
                        items={configuration?.items ?? []}
                        providers={providers}
                        credentials={credentials}
                        onCredential={openCredential}
                        onActivatePreset={(selected, model, region) =>
                            void activatePreset(selected, model, region)
                        }
                        personal={personal}
                        busy={busy}
                        togglingId={togglingId}
                        onToggleEnabled={requestEnabled}
                        onRefresh={() => void refresh()}
                        onConfigureDefault={openDefault}
                        onAdd={(selected) => open("new", selected)}
                        onEdit={open}
                        onTest={(model) => void test(model)}
                        onChange={(change, selected) => {
                            if (!providers) return;
                            setModalError(undefined);
                            setPendingChange({
                                input: { ...change, revision: providers.revision },
                                provider: selected,
                            });
                        }}
                    />
                    <Collapse
                        ghost
                        size="small"
                        className="models-help"
                        items={[
                            {
                                key: "configuration-help",
                                label: (
                                    <span className="models-help-label">
                                        <IconFont name="tip" />
                                        配置使用说明
                                    </span>
                                ),
                                children: (
                                    <ul>
                                        <li>
                                            同一供应商可添加多个模型。在模型列表中启停，通过「默认模型设置」选择默认模型。历史会话可继续查看。
                                        </li>
                                        <li>
                                            测试连接会发送少量测试内容并检查工具调用能力，可能产生少量费用。
                                        </li>
                                        <li>API Key 不会返回浏览器，也不会写入会话。</li>
                                    </ul>
                                ),
                            },
                        ]}
                    />
                </Space>
                <Modal
                    title="默认模型设置"
                    open={defaultOpen}
                    centered
                    width={460}
                    okText="保存"
                    cancelText="取消"
                    confirmLoading={busy}
                    okButtonProps={{ disabled: !defaultId || defaultId === currentDefault?.id }}
                    onOk={() => void saveDefault()}
                    onCancel={() => {
                        if (!busy) setDefaultOpen(false);
                    }}
                >
                    {defaultOpen && modalError && (
                        <Alert
                            type="error"
                            showIcon
                            title={modalError}
                            className="model-dialog-error"
                        />
                    )}
                    <p className="model-dialog-description">
                        {personal ? "用于本人新会话。" : "用于未选择其他模型的新会话。"}
                    </p>
                    <Form layout="vertical">
                        <Form.Item label="默认聊天模型" htmlFor="default-conversation-model">
                            <Select
                                id="default-conversation-model"
                                value={defaultId}
                                onChange={setDefaultId}
                                disabled={busy || enabledModels.length === 0}
                                placeholder={
                                    enabledModels.length
                                        ? "请选择已启用的模型"
                                        : "请先添加并启用模型"
                                }
                                options={enabledModels.map(({ id, name, provider }) => ({
                                    value: id,
                                    label: `${name} · ${providers?.installed.find((item) => item.id === provider)?.name ?? provider}`,
                                }))}
                            />
                        </Form.Item>
                    </Form>
                </Modal>
                <Modal
                    title="停用默认模型"
                    open={pendingDisable !== undefined}
                    centered
                    okText="停用模型"
                    cancelText="取消"
                    confirmLoading={busy}
                    cancelButtonProps={{ disabled: busy }}
                    onOk={() => {
                        if (pendingDisable) void updateEnabled(pendingDisable, false);
                    }}
                    onCancel={() => {
                        if (!busy) setPendingDisable(undefined);
                    }}
                >
                    {modalError && pendingDisable && (
                        <Alert
                            type="error"
                            showIcon
                            title={modalError}
                            className="model-dialog-error"
                        />
                    )}
                    <p>
                        停用「{pendingDisable?.name}
                        」后，该模型将取消默认设置。你可以在页面顶部选择新的默认模型。
                    </p>
                </Modal>
                <Modal
                    title={
                        pendingChange &&
                        {
                            install: "安装模型供应商",
                            upgrade: "升级模型供应商",
                            uninstall: "卸载模型供应商",
                        }[pendingChange.input.action]
                    }
                    open={pendingChange !== undefined}
                    centered
                    className={
                        pendingChange?.input.action === "uninstall" ? "" : "model-package-dialog"
                    }
                    width={pendingChange?.input.action === "uninstall" ? 520 : 640}
                    okText={
                        pendingChange &&
                        {
                            install: "确认安装",
                            upgrade: "确认升级",
                            uninstall: "确认卸载",
                        }[pendingChange.input.action]
                    }
                    okButtonProps={{ danger: pendingChange?.input.action === "uninstall" }}
                    cancelText="取消"
                    confirmLoading={busy}
                    onOk={() => void applyChange()}
                    onCancel={() => {
                        if (!busy) setPendingChange(undefined);
                    }}
                >
                    {modalError && (
                        <Alert
                            type="error"
                            showIcon
                            title={modalError}
                            className="model-dialog-error"
                        />
                    )}
                    {pendingChange && (
                        <div className="model-package-confirmation">
                            {pendingChange.input.action === "uninstall" ? (
                                <>
                                    <div className="model-provider-identity">
                                        <ModelProviderIcon provider={pendingChange.provider} />
                                        <h3>
                                            {pendingChange.provider.name}{" "}
                                            <Tag>{pendingChange.provider.version}</Tag>
                                        </h3>
                                    </div>
                                    <p>
                                        卸载会暂停使用该供应商的模型，已保存的配置和会话历史仍可保留。
                                    </p>
                                </>
                            ) : (
                                <>
                                    <div className="model-package-preview">
                                        <div className="model-package-preview-card">
                                            <div className="model-provider-identity">
                                                <ModelProviderIcon
                                                    provider={pendingChange.provider}
                                                />
                                                <div className="model-package-preview-identity">
                                                    <div className="model-provider-name">
                                                        <h3>{pendingChange.provider.name}</h3>
                                                        <Tag>{pendingChange.provider.version}</Tag>
                                                    </div>
                                                    <span>{pendingChange.provider.id}</span>
                                                </div>
                                            </div>
                                            {pendingChange.provider.description && (
                                                <p>{pendingChange.provider.description}</p>
                                            )}
                                        </div>
                                    </div>
                                    <h4>服务地域与 API 地址</h4>
                                    <ul>
                                        {pendingChange.provider.regions.map((region) => (
                                            <li key={region.id}>
                                                {region.label} · {region.baseURL}
                                            </li>
                                        ))}
                                    </ul>
                                </>
                            )}
                        </div>
                    )}
                </Modal>
                <Modal
                    title="添加 API 密钥"
                    open={credentialProvider !== undefined}
                    centered
                    width={500}
                    okText="保存"
                    cancelText="取消"
                    confirmLoading={busy}
                    onOk={() => credentialForm.submit()}
                    onCancel={() => {
                        if (!busy) {
                            credentialForm.resetFields();
                            setCredentialProvider(undefined);
                        }
                    }}
                    destroyOnHidden
                >
                    {credentialProvider && modalError && (
                        <Alert
                            type="error"
                            showIcon
                            title={modalError}
                            className="model-dialog-error"
                        />
                    )}
                    <p className="model-dialog-description">
                        {credentialProvider?.name} · API Key 由服务端加密保存
                    </p>
                    <Form
                        form={credentialForm}
                        layout="vertical"
                        disabled={busy}
                        onFinish={(values) => void saveCredential(values)}
                    >
                        <Form.Item name="name" label="凭据名称">
                            <Input maxLength={80} placeholder="可选，例如生产账号" />
                        </Form.Item>
                        <Form.Item
                            name="apiKey"
                            label="API Key"
                            rules={[{ required: true, whitespace: true }]}
                        >
                            <Input.Password
                                autoComplete="new-password"
                                maxLength={1024}
                                placeholder="请输入 API Key"
                            />
                        </Form.Item>
                        {(credentialProvider?.regions.length ?? 0) > 1 ? (
                            <Form.Item
                                name="region"
                                label="API Base URL"
                                rules={[{ required: true }]}
                            >
                                <Select
                                    options={
                                        credentialProvider?.regions.map(
                                            ({ id, label, baseURL }) => ({
                                                value: id,
                                                label: `${label} · ${baseURL}`,
                                            }),
                                        ) ?? []
                                    }
                                    onChange={(region) =>
                                        credentialForm.setFieldValue(
                                            "name",
                                            credentials.find(
                                                (item) =>
                                                    item.provider === credentialProvider?.id &&
                                                    item.region === region,
                                            )?.name ?? "",
                                        )
                                    }
                                />
                            </Form.Item>
                        ) : (
                            <>
                                <Form.Item name="region" hidden rules={[{ required: true }]}>
                                    <Input />
                                </Form.Item>
                                <Form.Item label="API Base URL" htmlFor="model-approved-api-url">
                                    <Input
                                        id="model-approved-api-url"
                                        value={
                                            credentialProvider?.regions.find(
                                                ({ id }) => id === credentialRegion,
                                            )?.baseURL ?? ""
                                        }
                                        readOnly
                                    />
                                </Form.Item>
                            </>
                        )}
                    </Form>
                </Modal>
                <Modal
                    title={editing === "new" ? "添加模型" : "编辑模型"}
                    centered
                    width={500}
                    className="model-api-dialog"
                    okText="保存模型"
                    cancelText="取消"
                    open={editing !== undefined}
                    onCancel={() => {
                        if (!busy) {
                            form.resetFields();
                            setEditing(undefined);
                        }
                    }}
                    onOk={() => form.submit()}
                    confirmLoading={busy}
                    cancelButtonProps={{ disabled: busy }}
                    destroyOnHidden
                >
                    {modalError && (
                        <Alert
                            type="error"
                            showIcon
                            title={modalError}
                            className="model-dialog-error"
                        />
                    )}
                    <p className="model-dialog-description">{provider?.name}</p>
                    <Form
                        form={form}
                        layout="vertical"
                        disabled={busy}
                        onFinish={(values) => void save(values)}
                    >
                        <Form.Item
                            name="provider"
                            label="供应商"
                            hidden={editing === "new"}
                            rules={[{ required: true }]}
                        >
                            <Select
                                options={(providers?.installed ?? []).map(({ id, name }) => ({
                                    value: id,
                                    label: name,
                                }))}
                                onChange={(id) =>
                                    form.setFieldValue(
                                        "region",
                                        providers?.installed.find((item) => item.id === id)
                                            ?.regions[0]?.id,
                                    )
                                }
                            />
                        </Form.Item>
                        <Form.Item
                            name="region"
                            label="服务地域"
                            hidden={modelRegions.length === 1}
                            rules={[{ required: true }]}
                        >
                            <Select
                                options={modelRegions.map(({ id, label }) => ({
                                    value: id,
                                    label,
                                }))}
                            />
                        </Form.Item>
                        <Form.Item
                            name="model"
                            label="模型名称"
                            rules={[{ required: true, whitespace: true }]}
                        >
                            {modelOptions.length ? (
                                <AutoComplete
                                    options={modelOptions}
                                    showSearch={{
                                        filterOption: (input, option) =>
                                            option?.label
                                                .toLowerCase()
                                                .includes(input.trim().toLowerCase()) ?? false,
                                    }}
                                >
                                    <Input maxLength={128} placeholder="选择推荐模型或手动填写" />
                                </AutoComplete>
                            ) : (
                                <Input maxLength={128} placeholder="填写供应商的 API 模型名称" />
                            )}
                        </Form.Item>
                        <Form.Item name="name" label="显示名称">
                            <Input maxLength={80} placeholder="不填则使用模型名称" />
                        </Form.Item>
                        {editing !== "new" && editing?.keySource === "model" && (
                            <Form.Item
                                name="apiKey"
                                label="独立 API Key"
                                extra="留空保留此模型的原密钥。"
                            >
                                <Input.Password autoComplete="new-password" maxLength={1024} />
                            </Form.Item>
                        )}
                    </Form>
                </Modal>
            </main>
        </PageContainer>
    );
}
