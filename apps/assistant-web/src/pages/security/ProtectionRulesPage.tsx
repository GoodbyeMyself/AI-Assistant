/** 防护Rules分页模块，负责 pages/security 下的实现。 */

import { useEffect, useState } from "react";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import {
    Alert,
    Button,
    Collapse,
    Empty,
    Form,
    Input,
    InputNumber,
    Select,
    Space,
    Switch,
    Tabs,
    Tooltip,
} from "antd";
import { SaveOutlined, PlusOutlined, DeleteOutlined, InfoCircleOutlined } from "@ant-design/icons";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import {
    securityPolicySchema,
    type SecurityConfiguration,
    type SecurityPolicy,
} from "@assistant/contracts";
import { SecurityExplanation } from "./SecurityExplanation.js";
import "./security.css";

type PolicyTab = "requests" | "quotas" | "execution" | "alerts";
type NumericField = {
    name: keyof SecurityPolicy;
    label: string;
    unit: string;
    min: number;
    max: number;
    help?: string;
};
const fieldGroups: Record<PolicyTab, NumericField[]> = {
    requests: [
        {
            name: "runsPerMinute",
            label: "每用户运行频率",
            unit: "次 / 分钟",
            min: 1,
            max: 60,
            help: "按滚动 60 秒统计，重复请求同样受限。",
        },
        {
            name: "userConcurrency",
            label: "每用户并发上限",
            unit: "个运行",
            min: 1,
            max: 5,
            help: "同一用户的所有会话共用此上限。",
        },
        {
            name: "platformConcurrency",
            label: "平台并发上限",
            unit: "个运行",
            min: 1,
            max: 50,
            help: "整个平台同时执行的运行总数。",
        },
    ],
    quotas: [
        {
            name: "userDailyTokens",
            label: "用户默认日额度",
            unit: "安全额度 / 日",
            min: 1000,
            max: 100000000,
        },
        {
            name: "tenantDailyTokens",
            label: "租户日额度",
            unit: "安全额度 / 日",
            min: 1000,
            max: 1000000000,
        },
        {
            name: "platformDailyTokens",
            label: "平台日额度",
            unit: "安全额度 / 日",
            min: 1000,
            max: 10000000000,
        },
    ],
    execution: [
        {
            name: "maxInputBytes",
            label: "模型输入大小",
            unit: "字节",
            min: 4096,
            max: 1048576,
            help: "包含历史消息、工具与附件等序列化输入，按 UTF-8 计算。",
        },
        {
            name: "maxOutputTokens",
            label: "模型输出上限",
            unit: "Token / 次",
            min: 128,
            max: 32768,
            help: "与模型自身配置取较小值。",
        },
        {
            name: "maxModelCallsPerRun",
            label: "每轮模型调用上限",
            unit: "次",
            min: 1,
            max: 20,
            help: "包含本轮摘要与子智能体的模型调用。",
        },
        { name: "maxToolCallsPerRun", label: "每轮工具调用上限", unit: "次", min: 1, max: 50 },
        {
            name: "runTimeoutMs",
            label: "最长运行时间",
            unit: "毫秒",
            min: 5000,
            max: 300000,
            help: "与部署启动策略取较严格值。",
        },
    ],
    alerts: [
        {
            name: "alertPercent",
            label: "额度告警阈值",
            unit: "%",
            min: 1,
            max: 100,
            help: "安全占额达到每日额度的此比例时提示。",
        },
        {
            name: "rejectionAlertThreshold",
            label: "请求拦截告警阈值",
            unit: "次",
            min: 1,
            max: 10000,
            help: "按当前用户在本进程的累计拦截次数判断，重启后重新计数。",
        },
    ],
};
const tabDescriptions: Record<PolicyTab, { title: string; description: string }> = {
    requests: {
        title: "控制请求速度与并行数量",
        description: "先限制请求频率，再限制用户与平台并发，减少集中请求带来的消耗。",
    },
    quotas: {
        title: "设置每日消耗边界",
        description: "用户、租户和平台共用三层额度检查，任意一层不足都会阻止新的模型调用。",
    },
    execution: {
        title: "约束单次运行的消耗",
        description: "限制每次模型输入、输出和每轮调用次数，避免一次任务持续消耗资源。",
    },
    alerts: {
        title: "提前发现异常消耗",
        description: "达到阈值后在平台内显示提醒；存在未知用量时也会提示，不发送外部通知。",
    },
};

/** 提供字段Tab。 */
function fieldTab(name: string): PolicyTab {
    if (name === "timezone" || name === "userOverrides") return "quotas";
    return (
        (Object.keys(fieldGroups) as PolicyTab[]).find((key) =>
            fieldGroups[key].some((field) => field.name === name),
        ) ?? "requests"
    );
}

/** 提供消息。 */
const message = (error: unknown) =>
    error instanceof AssistantApiError ? error.message : "操作失败，请刷新后重试。";

const owners = new WeakMap<AssistantApiTransport, number>();
let nextOwner = 0;

/** 渲染防护Rules分页组件。 */
export function ProtectionRulesPage(props: { transport: AssistantApiTransport; isAdmin: boolean }) {
    if (!props.isAdmin)
        return (
            <Alert
                type="info"
                showIcon
                title="需要平台管理员权限"
                description="个人使用记录请前往 Token 用量，请联系管理员调整保护规则。"
            />
        );
    if (!owners.has(props.transport)) owners.set(props.transport, ++nextOwner);
    return <SecurityManager key={owners.get(props.transport)} transport={props.transport} />;
}

/** 渲染安全Manager组件。 */
function SecurityManager({ transport }: { transport: AssistantApiTransport }) {
    const [configuration, setConfiguration] = useState<SecurityConfiguration>();
    const [error, setError] = useState<string>();
    const [notice, setNotice] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [activeTab, setActiveTab] = useState<PolicyTab>("requests");
    const [overrideOpen, setOverrideOpen] = useState<string[]>([]);
    const [form] = Form.useForm<SecurityPolicy>();
    useEffect(() => {
        let disposed = false;

        /** 加载当前状态。 */
        const load = async () => {
            try {
                const config = await transport.getSecurityConfiguration();
                if (disposed) return;
                setConfiguration(config);
                if (config) form.setFieldsValue(config.policy);
            } catch (e) {
                if (!disposed) setError(message(e));
            }
        };
        void load();
        return () => {
            disposed = true;
        };
    }, [transport, form]);

    /** 保存当前状态。 */
    const save = async () => {
        if (!configuration) return;
        let values: SecurityPolicy;
        try {
            values = await form.validateFields();
        } catch {
            const field = form.getFieldsError().find((item) => item.errors.length)?.name[0];
            if (typeof field === "string") setActiveTab(fieldTab(field));
            if (field === "userOverrides") setOverrideOpen(["users"]);
            setError("请检查标记的配置项后再保存。");
            return;
        }
        const parsed = securityPolicySchema.safeParse(values);
        if (!parsed.success) {
            const field = parsed.error.issues[0]?.path[0];
            setActiveTab(typeof field === "string" ? fieldTab(field) : "requests");
            setError("请检查配置范围、用户重复项及并发设置。");
            return;
        }
        setBusy(true);
        setError(undefined);
        setNotice(undefined);
        try {
            const saved = await transport.saveSecurityConfiguration({
                revision: configuration.revision,
                policy: parsed.data,
            });
            setConfiguration(saved);
            form.setFieldsValue(saved.policy);
            setDirty(false);
            setNotice("安全配置已保存。新运行使用最新单次限制，暂停和每日额度影响后续模型调用。");
        } catch (e) {
            setError(message(e));
        } finally {
            setBusy(false);
        }
    };

    /** 提供reload。 */
    const reload = async () => {
        setBusy(true);
        setError(undefined);
        try {
            const config = await transport.getSecurityConfiguration();
            setConfiguration(config);
            form.resetFields();
            setDirty(false);
            setNotice(undefined);
            form.setFieldsValue(config.policy);
        } catch (e) {
            setError(message(e));
        } finally {
            setBusy(false);
        }
    };
    return (
        <PageContainer
            className="security-page-container"
            header={{
                title: "安全防护",
                subTitle: "配置请求、并发和模型消耗的保护边界",
                tags: (
                    <Tooltip
                        title="默认规则影响此部署的所有租户；指定用户额度仅管理当前租户。"
                        trigger={["hover", "focus", "click"]}
                    >
                        <Button
                            type="text"
                            size="small"
                            className="security-scope-help"
                            aria-label="查看配置生效范围"
                            icon={<InfoCircleOutlined />}
                        >
                            部署级配置
                        </Button>
                    </Tooltip>
                ),
            }}
        >
            <main id="main-content" className="security-page">
                {error && (
                    <Alert
                        type="error"
                        showIcon
                        title={error}
                        closable
                        onClose={() => setError(undefined)}
                    />
                )}
                {notice && (
                    <Alert
                        type="success"
                        showIcon
                        title={notice}
                        closable
                        onClose={() => setNotice(undefined)}
                    />
                )}
                <ProCard className="security-settings">
                    <Form
                        form={form}
                        layout="vertical"
                        disabled={!configuration || busy}
                        onValuesChange={() => setDirty(true)}
                    >
                        <div className="security-pause-control">
                            <div>
                                <h3>模型调用状态</h3>
                                <p>
                                    切换后点击“保存配置”生效。暂停将阻止后续模型请求，已发出的请求不受影响；仍可查看历史和取消运行。
                                </p>
                            </div>
                            <Form.Item name="paused" valuePropName="checked" noStyle>
                                <Switch
                                    size="default"
                                    aria-label="暂停模型调用，开启为已暂停，关闭为允许调用"
                                    checkedChildren="已暂停"
                                    unCheckedChildren="允许调用"
                                />
                            </Form.Item>
                        </div>
                        <Tabs
                            activeKey={activeTab}
                            onChange={(key) => setActiveTab(key as PolicyTab)}
                            items={(
                                [
                                    ["requests", "请求与并发"],
                                    ["quotas", "每日额度"],
                                    ["execution", "单次运行"],
                                    ["alerts", "告警提醒"],
                                ] as const
                            ).map(([key, label]) => ({
                                key,
                                label,
                                forceRender: true,
                                children: (
                                    <div className="security-tab-panel">
                                        <div className="security-tab-intro">
                                            <h3>{tabDescriptions[key].title}</h3>
                                            <p>{tabDescriptions[key].description}</p>
                                        </div>
                                        <div className="security-fields-grid">
                                            {fieldGroups[key].map((field) => (
                                                <Form.Item
                                                    key={field.name}
                                                    name={field.name}
                                                    label={field.label}
                                                    extra={field.help}
                                                    rules={[
                                                        {
                                                            required: true,
                                                            type: "integer",
                                                            min: field.min,
                                                            max: field.max,
                                                        },
                                                    ]}
                                                >
                                                    <InputNumber
                                                        min={field.min}
                                                        max={field.max}
                                                        precision={0}
                                                        suffix={
                                                            <span className="security-input-unit">
                                                                {field.unit}
                                                            </span>
                                                        }
                                                    />
                                                </Form.Item>
                                            ))}
                                            {key === "quotas" && (
                                                <Form.Item
                                                    name="timezone"
                                                    label="每日重置时区"
                                                    extra="更改时区可能改变当天的预算窗口。"
                                                    rules={[{ required: true }]}
                                                >
                                                    <Select
                                                        options={[
                                                            {
                                                                value: "Asia/Shanghai",
                                                                label: "北京时间 · 每日 00:00",
                                                            },
                                                            {
                                                                value: "UTC",
                                                                label: "UTC · 每日 00:00",
                                                            },
                                                        ]}
                                                    />
                                                </Form.Item>
                                            )}
                                        </div>
                                        {key === "quotas" && (
                                            <Collapse
                                                className="security-user-overrides"
                                                activeKey={overrideOpen}
                                                onChange={(keys) =>
                                                    setOverrideOpen(
                                                        Array.isArray(keys) ? keys : [keys],
                                                    )
                                                }
                                                items={[
                                                    {
                                                        key: "users",
                                                        label: "指定用户每日额度",
                                                        forceRender: true,
                                                        children: (
                                                            <>
                                                                <p className="security-muted">
                                                                    未单独设置的用户使用默认额度。租户标识须与当前登录租户一致。
                                                                </p>
                                                                <Form.List name="userOverrides">
                                                                    {(items, { add, remove }) => (
                                                                        <div className="security-overrides-list">
                                                                            {!items.length && (
                                                                                <Empty
                                                                                    image={
                                                                                        Empty.PRESENTED_IMAGE_SIMPLE
                                                                                    }
                                                                                    description="尚未设置用户专属额度"
                                                                                />
                                                                            )}
                                                                            {items.map((item) => (
                                                                                <div
                                                                                    className="security-override-row"
                                                                                    key={item.key}
                                                                                >
                                                                                    <Form.Item
                                                                                        label="租户标识"
                                                                                        name={[
                                                                                            item.name,
                                                                                            "tenantId",
                                                                                        ]}
                                                                                        rules={[
                                                                                            {
                                                                                                required: true,
                                                                                            },
                                                                                        ]}
                                                                                    >
                                                                                        <Input
                                                                                            maxLength={
                                                                                                200
                                                                                            }
                                                                                            placeholder="当前租户 ID"
                                                                                        />
                                                                                    </Form.Item>
                                                                                    <Form.Item
                                                                                        label="用户标识"
                                                                                        name={[
                                                                                            item.name,
                                                                                            "userId",
                                                                                        ]}
                                                                                        rules={[
                                                                                            {
                                                                                                required: true,
                                                                                            },
                                                                                        ]}
                                                                                    >
                                                                                        <Input
                                                                                            maxLength={
                                                                                                200
                                                                                            }
                                                                                            placeholder="用户 ID"
                                                                                        />
                                                                                    </Form.Item>
                                                                                    <Form.Item
                                                                                        label="每日安全额度"
                                                                                        name={[
                                                                                            item.name,
                                                                                            "dailyTokens",
                                                                                        ]}
                                                                                        rules={[
                                                                                            {
                                                                                                required: true,
                                                                                                type: "integer",
                                                                                                min: 1000,
                                                                                                max: 100000000,
                                                                                            },
                                                                                        ]}
                                                                                    >
                                                                                        <InputNumber
                                                                                            min={
                                                                                                1000
                                                                                            }
                                                                                            max={
                                                                                                100000000
                                                                                            }
                                                                                            precision={
                                                                                                0
                                                                                            }
                                                                                        />
                                                                                    </Form.Item>
                                                                                    <Button
                                                                                        className="security-remove-override"
                                                                                        danger
                                                                                        type="text"
                                                                                        icon={
                                                                                            <DeleteOutlined aria-hidden="true" />
                                                                                        }
                                                                                        aria-label={`移除用户额度 ${item.name + 1}`}
                                                                                        onClick={() =>
                                                                                            remove(
                                                                                                item.name,
                                                                                            )
                                                                                        }
                                                                                    />
                                                                                </div>
                                                                            ))}
                                                                            <Button
                                                                                icon={
                                                                                    <PlusOutlined aria-hidden="true" />
                                                                                }
                                                                                disabled={
                                                                                    items.length >=
                                                                                    200
                                                                                }
                                                                                onClick={() =>
                                                                                    add()
                                                                                }
                                                                            >
                                                                                添加用户额度
                                                                            </Button>
                                                                        </div>
                                                                    )}
                                                                </Form.List>
                                                            </>
                                                        ),
                                                    },
                                                ]}
                                            />
                                        )}
                                    </div>
                                ),
                            }))}
                        />
                        <div className="security-save-bar">
                            <div>
                                <span
                                    className={`security-save-indicator${dirty ? " is-dirty" : ""}`}
                                />
                                <span>
                                    {dirty
                                        ? "有未保存的更改"
                                        : configuration
                                          ? `已保存 · 版本 ${configuration.revision}`
                                          : "正在读取配置"}
                                </span>
                                <p>保存不会清零已用额度。</p>
                            </div>
                            <Space>
                                <Button disabled={busy} onClick={() => void reload()}>
                                    重新载入
                                </Button>
                                <Button
                                    type="primary"
                                    icon={<SaveOutlined aria-hidden="true" />}
                                    loading={busy}
                                    disabled={!configuration || !dirty}
                                    onClick={() => void save()}
                                >
                                    保存配置
                                </Button>
                            </Space>
                        </div>
                    </Form>
                </ProCard>
                <SecurityExplanation />
            </main>
        </PageContainer>
    );
}
