/** 个人与平台模型配置的列表、编辑、连通性测试与默认模型设置。 */

import { IconFont, OperationFeedback } from "@assistant/assistant-ui";
import { useOperationMessage } from "../../components/useOperationMessage.js";
import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { PageContainer } from "@ant-design/pro-components";
import {
    Alert,
    AutoComplete,
    Collapse,
    Form,
    Input,
    InputNumber,
    Modal,
    Select,
    Space,
    Switch,
    Tag,
} from "antd";
import { useEffect, useState } from "react";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import type {
    ModelConfigurationDto,
    ModelDto,
    ModelInput,
    ModelProviderChange,
    ModelProviderDto,
    ModelProvidersDto,
} from "@assistant/contracts";

import { ModelProviderIcon } from "./ModelProviderIcon.js";
import { ModelProviderOverview } from "./ModelProviderOverview.js";
import "./models.css";

/** 将 AssistantApiError 转为页面可读文案，其余错误用通用提示。 */
const errorMessage = (error: unknown) =>
    error instanceof AssistantApiError ? error.message : "操作失败，请刷新后重试。";
const owners = new WeakMap<AssistantApiTransport, number>();
let ownerId = 0;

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
    const [items, setItems] = useState<ModelDto[]>([]);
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
    return (
        <PageContainer
            header={{ title: false, subTitle: "可在聊天中使用；配置和密钥由平台管理员维护。" }}
        >
            {error && <OperationFeedback content={error} />}
            <Table<ModelDto>
                rowKey="id"
                dataSource={items}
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
    const [form] = Form.useForm<ModelInput>();
    const providerId = Form.useWatch("provider", form);
    const provider = providers?.installed.find(({ id }) => id === providerId);
    const regionId = Form.useWatch("region", form);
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

    /** 打开编辑弹窗；新建时预填供应商默认值，并在尚无默认模型时勾选 isDefault。 */
    const open = (model: ModelDto | "new", selected?: ModelProviderDto) => {
        setModalError(undefined);
        setEditing(model);
        form.resetFields();
        form.setFieldsValue(
            model === "new"
                ? {
                      ...(selected
                          ? { provider: selected.id, region: selected.regions[0]!.id }
                          : {}),
                      enabled: true,
                      isDefault: !configuration?.items.some((m) => m.isDefault),
                      maxTokens: 2048,
                      temperature: 0,
                  }
                : { ...model },
        );
    };

    /** 校验表单后带 revision 提交；空 apiKey 表示保留服务端已有密钥。 */
    const save = async () => {
        const values = await form.validateFields();
        if (!configuration) return;
        setBusy(true);
        setModalError(undefined);
        setNotice(undefined);
        try {
            const input = {
                ...values,
                revision: configuration.revision,
                ...(values.apiKey?.trim() ? { apiKey: values.apiKey.trim() } : {}),
            };
            if (!values.apiKey?.trim()) delete input.apiKey;
            if (input.autoCompactTokenLimit == null) delete input.autoCompactTokenLimit;
            setConfiguration(await transport.saveModel(input, editing !== "new", scope));
            form.resetFields();
            setEditing(undefined);
            setNotice({ ok: true, message: "模型配置已保存，后续请求即时生效。" });
        } catch (e) {
            setModalError(errorMessage(e));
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
        const { id, name, provider, region, maxTokens, temperature, autoCompactTokenLimit } = model;
        setBusy(true);
        setTogglingId(id);
        setError(undefined);
        setModalError(undefined);
        setNotice(undefined);
        try {
            // 显式构造写入字段，省略 API Key 以保留现有密钥。
            const input: ModelInput = {
                revision: configuration.revision,
                id,
                name,
                provider,
                region,
                maxTokens,
                temperature,
                autoCompactTokenLimit,
                model: model.model,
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
                        personal={personal}
                        loading={!configuration && !error}
                        busy={busy}
                        togglingId={togglingId}
                        onToggleEnabled={requestEnabled}
                        onRefresh={() => void refresh()}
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
                                            同一供应商可添加多个模型。在模型列表中启停，在编辑中设置默认模型。历史会话可继续查看。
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
                        」后，该模型将取消默认设置。你可以在编辑中指定新的默认模型。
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
                            <div className="model-provider-identity">
                                <ModelProviderIcon provider={pendingChange.provider} />
                                <h3>
                                    {pendingChange.provider.name}{" "}
                                    <Tag>{pendingChange.provider.version}</Tag>
                                </h3>
                            </div>
                            {pendingChange.input.action === "uninstall" ? (
                                <p>
                                    卸载会暂停使用该供应商的模型，已保存的配置和会话历史仍可保留。
                                </p>
                            ) : (
                                <ul>
                                    {pendingChange.provider.regions.map((region) => (
                                        <li key={region.id}>
                                            {region.label} · {region.baseURL}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}
                </Modal>
                <Modal
                    title={editing === "new" ? "配置模型 API" : "编辑模型 API"}
                    centered
                    width={640}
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
                    onOk={() => {
                        void save().catch(() => undefined);
                    }}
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
                    <Form form={form} layout="vertical" preserve={false} disabled={busy}>
                        <h3>模型信息</h3>
                        <div className="model-api-grid">
                            <Form.Item
                                name="id"
                                label="模型标识"
                                rules={[
                                    {
                                        required: true,
                                        max: personal ? 37 : 64,
                                        pattern: /^[a-z0-9][a-z0-9._-]{0,63}$/,
                                        message: "使用小写字母、数字、点、横线或下划线",
                                    },
                                ]}
                            >
                                <Input
                                    disabled={editing !== "new"}
                                    maxLength={personal ? 37 : 64}
                                    placeholder="例如 business-chat"
                                />
                            </Form.Item>
                            <Form.Item
                                name="name"
                                label="显示名称"
                                rules={[{ required: true, whitespace: true }]}
                            >
                                <Input maxLength={80} placeholder="例如 业务助手" />
                            </Form.Item>
                        </div>
                        <h3>API 连接</h3>
                        <div className="model-api-grid">
                            <Form.Item name="provider" label="供应商" rules={[{ required: true }]}>
                                <Select
                                    disabled={editing === "new"}
                                    options={(providers?.installed ?? []).map((item) => ({
                                        value: item.id,
                                        label: item.name,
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
                            <Form.Item name="region" label="服务地域" rules={[{ required: true }]}>
                                <Select
                                    disabled={provider?.regions.length === 1}
                                    options={(provider?.regions ?? []).map(({ id, label }) => ({
                                        value: id,
                                        label,
                                    }))}
                                />
                            </Form.Item>
                        </div>
                        <Form.Item
                            name="model"
                            label="模型名称"
                            rules={[{ required: true }]}
                            extra={
                                modelOptions.length
                                    ? "可选择推荐模型或手动填写。实际可用性以账号权限和连接测试为准。"
                                    : "填写账号有权调用、支持工具调用的模型名称。"
                            }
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
                                <Input maxLength={128} placeholder="填写供应商的模型名称" />
                            )}
                        </Form.Item>
                        <Form.Item
                            name="apiKey"
                            label="API Key"
                            extra={
                                editing !== "new"
                                    ? "留空保留现有密钥；更换供应商或地域时必须重新填写。"
                                    : "密钥仅加密保存在服务端。"
                            }
                            rules={editing === "new" ? [{ required: true, whitespace: true }] : []}
                        >
                            <Input.Password autoComplete="new-password" maxLength={1024} />
                        </Form.Item>
                        <h3>调用参数</h3>
                        <div className="model-api-grid">
                            <Form.Item
                                name="maxTokens"
                                label="最大输出 Token"
                                rules={[{ required: true }]}
                            >
                                <InputNumber min={128} max={32768} />
                            </Form.Item>
                            <Form.Item
                                name="temperature"
                                label="Temperature"
                                rules={[{ required: true }]}
                            >
                                <InputNumber min={0} max={2} step={0.1} />
                            </Form.Item>
                            <Form.Item
                                name="autoCompactTokenLimit"
                                label="自动压缩 Token 上限"
                                extra="留空时按模型输入窗口自动计算。"
                            >
                                <InputNumber min={1024} max={10000000} precision={0} />
                            </Form.Item>
                        </div>
                        <Space size="large">
                            <Form.Item name="enabled" label="启用" valuePropName="checked">
                                <Switch />
                            </Form.Item>
                            <Form.Item name="isDefault" label="默认模型" valuePropName="checked">
                                <Switch />
                            </Form.Item>
                        </Space>
                    </Form>
                </Modal>
            </main>
        </PageContainer>
    );
}
