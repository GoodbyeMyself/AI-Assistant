/** 查看工具贡献的方法、调用参数和已安装独立方法的设置。 */
import { useState } from "react";
import { AppstoreOutlined, ArrowLeftOutlined, RightOutlined } from "@ant-design/icons";
import { Alert, Button, Drawer, Empty, Space, Switch, Tabs, Tag } from "antd";

export type ToolMethod = {
    id: string;
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
};

export type ToolDetails = {
    name: string;
    identity: string;
    description?: string | undefined;
    icon?: string | undefined;
    methods: ToolMethod[];
    skills?: string[];
};

/** 只解析可展示的 JSON Schema 字段，兼容旧版内置目录。 */
function fields(schema: Record<string, unknown>) {
    const properties = schema["properties"];
    if (!properties || typeof properties !== "object" || Array.isArray(properties)) return [];
    const required: readonly unknown[] = Array.isArray(schema["required"])
        ? schema["required"]
        : [];
    return Object.entries(properties as Record<string, unknown>).flatMap(([name, value]) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return [];
        const property = value as Record<string, unknown>;
        const type = property["type"];
        const description = property["description"];
        return [
            {
                name,
                type: typeof type === "string" ? type : "",
                description: typeof description === "string" ? description : "",
                required: required.includes(name),
            },
        ];
    });
}

/** 抽屉内切换方法，保存通过父组件提交已安装制品的修订号。 */
export function ToolDetailsDrawer({
    details,
    onClose,
    disabledActions,
    onConfigure,
}: {
    details: ToolDetails;
    onClose: () => void;
    disabledActions?: string[] | undefined;
    onConfigure?: ((actionId: string, enabled: boolean) => Promise<void>) | undefined;
}) {
    const [method, selectMethod] = useState<ToolMethod>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    /** 保存成功后由更新后的目录重绘当前开关。 */
    async function configure(enabled: boolean) {
        if (!method || !onConfigure || busy) return;
        setBusy(true);
        setError("");
        try {
            await onConfigure(method.id, enabled);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "设置保存失败，请重试。");
        } finally {
            setBusy(false);
        }
    }

    const parameters = method ? fields(method.inputSchema) : [];
    return (
        <Drawer
            title={method?.name ?? details.name}
            open
            size="min(440px, 100vw)"
            onClose={onClose}
        >
            {method && (
                <Button
                    type="link"
                    icon={<ArrowLeftOutlined />}
                    onClick={() => {
                        selectMethod(undefined);
                        setError("");
                    }}
                >
                    返回方法列表
                </Button>
            )}
            <div className="tool-details__summary">
                <span className="integration-package__icon" aria-hidden="true">
                    {details.icon ? <img src={details.icon} alt="" /> : <AppstoreOutlined />}
                </span>
                <div>
                    <div>{details.identity}</div>
                    {(method?.description ?? details.description) && (
                        <p>{method?.description ?? details.description}</p>
                    )}
                </div>
            </div>
            {method ? (
                <Tabs
                    defaultActiveKey="parameters"
                    items={[
                        {
                            key: "parameters",
                            label: "参数",
                            children: parameters.length ? (
                                <dl className="tool-details__parameters">
                                    {parameters.map(({ name, type, required, description }) => (
                                        <div key={name}>
                                            <dt>
                                                <span>{name}</span> {type && <Tag>{type}</Tag>}{" "}
                                                {required && <Tag color="orange">必填</Tag>}
                                            </dt>
                                            {description && <dd>{description}</dd>}
                                        </div>
                                    ))}
                                </dl>
                            ) : (
                                <Empty
                                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                                    description="此方法无需输入参数"
                                />
                            ),
                        },
                        {
                            key: "settings",
                            label: "设置",
                            children: onConfigure ? (
                                <Space direction="vertical">
                                    {error && <Alert type="error" title={error} />}
                                    <Space>
                                        <span>启用方法</span>
                                        <Switch
                                            aria-label="启用方法"
                                            loading={busy}
                                            checked={!disabledActions?.includes(method.id)}
                                            onChange={(enabled) => void configure(enabled)}
                                        />
                                    </Space>
                                </Space>
                            ) : (
                                <Empty
                                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                                    description="此方法没有可编辑的设置"
                                />
                            ),
                        },
                    ]}
                />
            ) : (
                <>
                    <h3>{details.methods.length} 个方法</h3>
                    <div className="tool-details__methods">
                        {details.methods.map((action) => (
                            <button
                                key={action.id}
                                type="button"
                                onClick={() => selectMethod(action)}
                            >
                                <span>
                                    <strong>{action.name}</strong>
                                    <small>{action.description}</small>
                                </span>
                                {disabledActions?.includes(action.id) && <Tag>已停用</Tag>}
                                <RightOutlined aria-hidden="true" />
                            </button>
                        ))}
                    </div>
                    {!!details.skills?.length && (
                        <>
                            <h3>Skills</h3>
                            {details.skills.map((id) => (
                                <Tag key={id}>{id}</Tag>
                            ))}
                        </>
                    )}
                </>
            )}
        </Drawer>
    );
}
