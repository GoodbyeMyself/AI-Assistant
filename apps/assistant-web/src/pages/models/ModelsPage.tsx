/** 模型分页模块，负责 pages/models 下的实现。 */

import { RefreshButton } from "../../components/RefreshButton.js";
import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { TABLE_PAGINATION } from "../../config/pagination.js";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import {
    Alert,
    Button,
    Collapse,
    Form,
    Input,
    InputNumber,
    Modal,
    Select,
    Space,
    Switch,
    Tag,
    Tabs,
    Tooltip,
} from "antd";
import { ApiOutlined, EditOutlined, InfoCircleOutlined } from "@ant-design/icons";
import { useEffect, useState } from "react";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import type { ModelConfigurationDto, ModelDto, ModelInput } from "@assistant/contracts";

import "./models.css";

/** 提供错误消息。 */
const errorMessage = (error: unknown) =>
    error instanceof AssistantApiError ? error.message : "操作失败，请刷新后重试。";
const owners = new WeakMap<AssistantApiTransport, number>();
let ownerId = 0;

/** 渲染模型分页组件。 */
export function ModelsPage({
    transport,
    isAdmin,
}: {
    transport: AssistantApiTransport;
    isAdmin: boolean;
}) {
    if (!owners.has(transport)) owners.set(transport, ++ownerId);
    if (isAdmin)
        return (
            <ModelManager
                key={`${owners.get(transport)}:platform`}
                transport={transport}
                personal={false}
            />
        );
    return (
        <Tabs
            className="model-scope-tabs"
            defaultActiveKey="personal"
            destroyOnHidden
            items={[
                {
                    key: "personal",
                    label: "我的模型",
                    children: (
                        <ModelManager
                            key={`${owners.get(transport)}:personal`}
                            transport={transport}
                            personal
                        />
                    ),
                },
                {
                    key: "platform",
                    label: "平台共享模型",
                    children: <SharedModels transport={transport} />,
                },
            ]}
        />
    );
}

/** 渲染Shared模型组件。 */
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
            {error && <Alert type="error" title={error} />}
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

/** 渲染模型Manager组件。 */
function ModelManager({
    transport,
    personal,
}: {
    transport: AssistantApiTransport;
    personal: boolean;
}) {
    const scope = personal ? "personal" : "platform";
    const [configuration, setConfiguration] = useState<ModelConfigurationDto>();
    const [error, setError] = useState<string>();
    const [notice, setNotice] = useState<{ ok: boolean; message: string }>();
    const [busy, setBusy] = useState(false);
    const [editing, setEditing] = useState<ModelDto | "new">();
    const [form] = Form.useForm<ModelInput>();
    const provider = Form.useWatch("provider", form);
    useEffect(() => {
        let disposed = false;
        void transport
            .getModelConfiguration(scope)
            .then((data) => {
                if (!disposed) setConfiguration(data);
            })
            .catch((e: unknown) => {
                if (!disposed) setError(errorMessage(e));
            });
        return () => {
            disposed = true;
        };
    }, [transport, scope]);

    /** 刷新当前状态。 */
    const refresh = async () => {
        setBusy(true);
        setError(undefined);
        try {
            setConfiguration(await transport.getModelConfiguration(scope));
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setBusy(false);
        }
    };

    /** 打开当前状态。 */
    const open = (model: ModelDto | "new") => {
        setEditing(model);
        form.resetFields();
        form.setFieldsValue(
            model === "new"
                ? {
                      provider: "deepseek",
                      region: "cn",
                      enabled: true,
                      isDefault: !configuration?.items.some((m) => m.isDefault),
                      maxTokens: 2048,
                      temperature: 0,
                  }
                : { ...model },
        );
    };

    /** 保存当前状态。 */
    const save = async () => {
        const values = await form.validateFields();
        if (!configuration) return;
        setBusy(true);
        setError(undefined);
        setNotice(undefined);
        try {
            const input = {
                ...values,
                revision: configuration.revision,
                ...(values.apiKey?.trim() ? { apiKey: values.apiKey.trim() } : {}),
            };
            if (!values.apiKey?.trim()) delete input.apiKey;
            setConfiguration(await transport.saveModel(input, editing !== "new", scope));
            form.resetFields();
            setEditing(undefined);
            setNotice({ ok: true, message: "模型配置已保存，后续请求即时生效。" });
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setBusy(false);
        }
    };

    /** 验证当前状态。 */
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
                    : "由管理员维护，已启用模型供平台用户选择使用。",
            }}
        >
            <main id="main-content">
                <Space vertical size="middle" style={{ width: "100%" }}>
                    {error && (
                        <Alert
                            closable
                            type="error"
                            showIcon
                            title={error}
                            onClose={() => setError(undefined)}
                        />
                    )}
                    {notice && (
                        <Alert
                            closable
                            type={notice.ok ? "success" : "warning"}
                            showIcon
                            title={notice.message}
                            onClose={() => setNotice(undefined)}
                        />
                    )}
                    <ProCard
                        title="可用模型"
                        extra={
                            <Space>
                                <RefreshButton
                                    label="刷新模型列表"
                                    loading={busy}
                                    onClick={() => void refresh()}
                                />
                                <Button
                                    type="primary"
                                    disabled={!configuration || busy}
                                    onClick={() => open("new")}
                                >
                                    新增模型
                                </Button>
                            </Space>
                        }
                    >
                        <Table<ModelDto>
                            loading={!configuration && !error}
                            dataSource={configuration?.items ?? []}
                            rowKey="id"
                            pagination={TABLE_PAGINATION}
                            scroll={{ x: "max-content" }}
                            locale={{ emptyText: "尚未配置模型，请新增模型并设置默认模型。" }}
                            columns={[
                                { title: "显示名称", dataIndex: "name" },
                                {
                                    title: "供应商",
                                    render: (_, m) =>
                                        m.provider === "deepseek" ? "DeepSeek" : "阿里通义千问",
                                },
                                { title: "模型名称", dataIndex: "model" },
                                {
                                    title: "地域",
                                    render: (_, m) =>
                                        m.provider === "deepseek"
                                            ? "官方服务"
                                            : {
                                                  cn: "中国内地（北京）",
                                                  intl: "国际（新加坡）",
                                                  us: "美国（弗吉尼亚）",
                                              }[m.region],
                                },
                                {
                                    title: "状态",
                                    render: (_, m) => (
                                        <Space>
                                            <Tag color={m.enabled ? "green" : "default"}>
                                                {m.enabled ? "已启用" : "已停用"}
                                            </Tag>
                                            {m.isDefault && <Tag color="blue">默认</Tag>}
                                        </Space>
                                    ),
                                },
                                {
                                    title: "密钥",
                                    render: (_, m) => (m.keyConfigured ? "已加密配置" : "未配置"),
                                },
                                { title: "配置版本", dataIndex: "version" },
                                {
                                    title: "操作",
                                    width: 104,
                                    align: "center",
                                    render: (_, m) => (
                                        <Space size={4}>
                                            <Tooltip title="编辑模型">
                                                <span>
                                                    <Button
                                                        type="text"
                                                        icon={<EditOutlined />}
                                                        aria-label={`编辑模型 ${m.id}`}
                                                        disabled={busy}
                                                        onClick={() => open(m)}
                                                    />
                                                </span>
                                            </Tooltip>
                                            <Tooltip title="测试连接">
                                                <span>
                                                    <Button
                                                        color="orange"
                                                        variant="text"
                                                        icon={<ApiOutlined />}
                                                        aria-label={`测试模型 ${m.id} 连接`}
                                                        disabled={busy}
                                                        onClick={() => void test(m)}
                                                    />
                                                </span>
                                            </Tooltip>
                                        </Space>
                                    ),
                                },
                            ]}
                        />
                    </ProCard>
                    <Collapse
                        ghost
                        size="small"
                        className="models-help"
                        items={[
                            {
                                key: "configuration-help",
                                label: (
                                    <Space size={6}>
                                        <InfoCircleOutlined aria-hidden="true" />
                                        配置使用说明
                                    </Space>
                                ),
                                children: (
                                    <ul>
                                        <li>
                                            同一供应商可添加多个模型；在编辑中启用、停用或设为默认，停用不删除历史会话。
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
                    title={editing === "new" ? "新增模型" : "编辑模型"}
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
                    <Form form={form} layout="vertical" preserve={false}>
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
                                placeholder="例如 deepseek-main"
                            />
                        </Form.Item>
                        <Form.Item
                            name="name"
                            label="显示名称"
                            rules={[{ required: true, whitespace: true }]}
                        >
                            <Input maxLength={80} placeholder="例如 DeepSeek 业务助手" />
                        </Form.Item>
                        <Form.Item name="provider" label="供应商" rules={[{ required: true }]}>
                            <Select
                                options={[
                                    { value: "deepseek", label: "DeepSeek" },
                                    { value: "qwen", label: "阿里通义千问（百炼）" },
                                ]}
                            />
                        </Form.Item>
                        <Form.Item
                            name="region"
                            label="服务地域"
                            rules={[{ required: true }]}
                            extra={
                                provider === "qwen"
                                    ? "使用百炼按量 API Key，密钥与地域必须匹配。"
                                    : "DeepSeek 使用官方 API 地址。"
                            }
                        >
                            <Select
                                disabled={provider === "deepseek"}
                                options={[
                                    { value: "cn", label: "中国内地（北京）" },
                                    { value: "intl", label: "国际（新加坡）" },
                                    { value: "us", label: "美国（弗吉尼亚）" },
                                ]}
                            />
                        </Form.Item>
                        <Form.Item
                            name="model"
                            label="模型名称"
                            rules={[{ required: true }]}
                            extra="填写账号有权调用、支持工具调用的模型名称。"
                        >
                            <Input
                                maxLength={128}
                                placeholder={
                                    provider === "qwen"
                                        ? "例如 qwen-plus"
                                        : "填写 DeepSeek 模型名称"
                                }
                            />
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
                        <Space align="start">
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
                        </Space>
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
