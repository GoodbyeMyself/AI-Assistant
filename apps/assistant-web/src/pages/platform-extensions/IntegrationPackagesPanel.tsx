/** 显示独立制品的状态及管理员安装入口。 */
import { useEffect, useState } from "react";
import { Alert, Button, Card, Empty, Modal, Space, Tag } from "antd";
import { DeleteOutlined, FileTextOutlined, MessageOutlined, TagOutlined } from "@ant-design/icons";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import type {
    IntegrationCatalog,
    IntegrationChange,
    IntegrationKind,
    IntegrationPackage,
} from "@assistant/contracts";
import { PlatformToolCards } from "./PlatformExtensionsPage.js";
import { ToolDetailsDrawer, type ToolDetails } from "./ToolDetailsDrawer.js";
import { RowActionButton } from "../../components/RowActionButton.js";
import { IntegrationLoading } from "./IntegrationLoading.js";
import "./integration-packages.css";

type Selection = {
    item: IntegrationPackage;
    action: IntegrationChange["action"];
    revision: number;
};
const actions = { install: "安装", upgrade: "升级", uninstall: "卸载" };

/** 目录卡片与确认预览共用制品图标及缺省样式。 */
function PackageIcon({ item }: { item: IntegrationPackage }) {
    const Icon = item.kind === "tool" ? FileTextOutlined : MessageOutlined;
    return (
        <span className="integration-package__icon" aria-hidden="true">
            {item.iconPng ? <img src={`data:image/png;base64,${item.iconPng}`} alt="" /> : <Icon />}
        </span>
    );
}

/** 呈现签名清单中的身份、能力标签和生命周期入口。 */
function PackageCard({
    item,
    action,
    busy,
    onSelect,
    onDetails,
}: {
    item: IntegrationPackage;
    action: IntegrationChange["action"];
    busy: boolean;
    onSelect: () => void;
    onDetails: () => void;
}) {
    const label = item.kind === "tool" ? "工具" : "扩展";
    const candidate = action === "install";
    const installed = action === "uninstall";
    const compact = installed || (!candidate && item.kind === "tool");
    const publisher = item.publisher ? `${item.publisher} / ${item.id}` : item.id;
    return (
        <Card
            size="small"
            className={
                candidate
                    ? "integration-package integration-package--candidate"
                    : item.kind === "tool" && installed
                      ? "integration-package integration-package--inspectable"
                      : "integration-package"
            }
        >
            {item.kind === "tool" && installed && (
                <button
                    type="button"
                    className="integration-package__open"
                    aria-label={`查看${item.name}的方法`}
                    onClick={onDetails}
                />
            )}
            {candidate && item.kind === "tool" && (
                <span className="integration-package__kind">{label}</span>
            )}
            <div className="integration-package__heading">
                <PackageIcon item={item} />
                <div className="integration-package__identity">
                    <div className="integration-package__title">
                        <h4>{item.name}</h4>
                        <Tag>{item.version}</Tag>
                    </div>
                    {compact ? (
                        <p className="integration-package__description">{item.description}</p>
                    ) : (
                        <span className="integration-package__publisher">{publisher}</span>
                    )}
                </div>
                {installed && (
                    <RowActionButton
                        label={item.kind === "tool" ? "卸载工具" : "移除扩展"}
                        icon={<DeleteOutlined />}
                        className="integration-package__remove"
                        size="small"
                        disabled={busy}
                        onClick={onSelect}
                    />
                )}
            </div>
            {!compact && <p className="integration-package__description">{item.description}</p>}
            <div className="integration-package__footer">
                {compact && <span className="integration-package__publisher">{publisher}</span>}
                {!installed && (item.kind === "tool" || action === "upgrade") && (
                    <div className="integration-package__tags">
                        {(item.tags?.length ? item.tags : [label]).map((tag) => (
                            <Tag key={tag} icon={<TagOutlined aria-hidden="true" />}>
                                {tag}
                            </Tag>
                        ))}
                    </div>
                )}
                {installed ? (
                    <span className="integration-package__source">来自 MARKETPLACE</span>
                ) : (
                    <div
                        className={candidate ? "integration-package__candidate-actions" : undefined}
                    >
                        <Button
                            size={candidate ? "middle" : "small"}
                            autoInsertSpace={false}
                            type={action === "install" ? "primary" : "default"}
                            disabled={busy}
                            onClick={onSelect}
                        >
                            {actions[action]}
                        </Button>
                        {candidate && (
                            <Button autoInsertSpace={false} onClick={onDetails}>
                                详情
                            </Button>
                        )}
                    </div>
                )}
            </div>
        </Card>
    );
}

/** 管理目录读取及带摘要和修订号的安装确认。 */
export function IntegrationPackagesPanel({
    transport,
    kind,
}: {
    transport: AssistantApiTransport;
    kind: IntegrationKind;
}) {
    const [catalog, setCatalog] = useState<IntegrationCatalog & { configured?: boolean }>();
    const [revision, setRevision] = useState(0);
    const [selected, select] = useState<Selection>();
    const [details, setDetails] = useState<IntegrationPackage>();
    const [builtinDetails, setBuiltinDetails] = useState<ToolDetails>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [failure, setFailure] = useState("");
    useEffect(() => {
        let alive = true;
        void transport
            .integrationCatalog()
            .then((value) => {
                if (alive) {
                    setCatalog(value);
                    setError("");
                }
            })
            .catch((cause: unknown) => {
                if (!alive) return;

                setCatalog(undefined);
                setError(
                    cause instanceof AssistantApiError && cause.code === "INTEGRATIONS_UNAVAILABLE"
                        ? "集成运行服务暂不可用，请恢复服务后重新进入此页。"
                        : "无法读取独立制品目录。",
                );
            });
        return () => {
            alive = false;
        };
    }, [transport, revision]);

    /** 只确认本次看到的版本，刷新后由管理员重新选择。 */
    async function apply() {
        if (!selected || !catalog || busy) return;
        const { item, action, revision } = selected;
        setBusy(true);
        try {
            await transport.changeIntegration({
                kind,
                id: item.id,
                digest: item.digest,
                action,
                revision,
            });
            select(undefined);
            setRevision((previous) => previous + 1);
        } catch (cause) {
            setFailure(
                cause instanceof AssistantApiError ? cause.message : "操作失败，请刷新后重试。",
            );
        } finally {
            setBusy(false);
        }
    }

    const installed = catalog?.installed.filter((item) => item.kind === kind) ?? [];
    const available = catalog?.available.filter((item) => item.kind === kind) ?? [];
    const pending = available.filter((item) => !installed.some(({ id }) => id === item.id));
    const upgrades = available.filter((item) => installed.some(({ id }) => id === item.id));
    const configuredTool = details && installed.find(({ digest }) => digest === details.digest);

    /** 以目录修订号提交单个方法的启用状态。 */
    async function configureAction(actionId: string, enabled: boolean) {
        if (!catalog || !configuredTool) return;
        const result = await transport.changeIntegration({
            kind: "tool",
            id: configuredTool.id,
            digest: configuredTool.digest,
            revision: catalog.revision,
            action: "configure-action",
            actionId,
            enabled,
        });
        const disabled = new Set(configuredTool.disabledActions);
        if (enabled) disabled.delete(actionId);
        else disabled.add(actionId);
        setCatalog({
            ...catalog,
            revision: result.revision,
            installed: catalog.installed.map((item) =>
                item.digest === configuredTool.digest
                    ? { ...item, disabledActions: [...disabled] }
                    : item,
            ),
        });
    }
    const groups = [
        { title: "已安装", items: installed, action: "uninstall" },
        { title: "待安装", items: pending, action: "install" },
        { title: "可升级", items: upgrades, action: "upgrade" },
    ] as const;
    const removingExtension = kind === "extension" && selected?.action === "uninstall";
    const installing = selected?.action === "install";
    const loading = !catalog && !error;

    /** 共用卡片操作，并保留选择当时的目录修订号。 */
    function renderCards(items: IntegrationPackage[], action: IntegrationChange["action"]) {
        return items.map((item) => (
            <PackageCard
                key={item.digest}
                item={item}
                action={action}
                busy={busy}
                onDetails={() => setDetails(item)}
                onSelect={() => {
                    setFailure("");
                    if (catalog) select({ item, action, revision: catalog.revision });
                }}
            />
        ));
    }

    return (
        <Space
            className="integration-catalog"
            direction="vertical"
            size="middle"
            style={{ display: "flex" }}
        >
            {kind === "tool" && (
                <section
                    className="integration-package-grid integration-tools__available"
                    aria-label="可用工具"
                >
                    <PlatformToolCards
                        transport={transport}
                        onInspect={setBuiltinDetails}
                        showLoading={!loading}
                    />
                    {renderCards(installed, "uninstall")}
                </section>
            )}
            {error && <Alert type="error" title={error} />}
            {catalog?.configured === false && (
                <Alert type="info" title="尚未配置独立集成运行服务。" />
            )}
            {loading && <IntegrationLoading label="正在读取制品目录" />}
            {catalog?.configured !== false &&
                catalog &&
                groups
                    .filter(
                        ({ action, items }) =>
                            action === "install" ||
                            (items.length > 0 && (kind === "extension" || action !== "uninstall")),
                    )
                    .map(({ title, items, action }) => {
                        const cards =
                            items.length === 0 ? (
                                <Empty
                                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                                    description="暂无制品"
                                />
                            ) : (
                                <div
                                    className={
                                        action === "install"
                                            ? "integration-package-grid integration-catalog__candidates"
                                            : action === "uninstall"
                                              ? "integration-package-grid integration-catalog__installed"
                                              : "integration-package-grid"
                                    }
                                >
                                    {renderCards(items, action)}
                                </div>
                            );
                        return (
                            <section key={action} aria-label={title}>
                                {kind === "extension" && action === "install" ? (
                                    <details
                                        open
                                        className="integration-catalog__extension-directory"
                                    >
                                        <summary>从 Marketplace 安装</summary>
                                        {cards}
                                    </details>
                                ) : (
                                    <>
                                        {action !== "uninstall" && <h3>{title}</h3>}
                                        {cards}
                                    </>
                                )}
                            </section>
                        );
                    })}
            <Modal
                open={!!selected}
                title={
                    installing
                        ? "安装集成"
                        : selected &&
                          (removingExtension ? "确认移除扩展" : `确认${actions[selected.action]}`)
                }
                centered={installing}
                width={installing ? 560 : 520}
                className={installing ? "integration-install-dialog" : ""}
                okText={selected && (removingExtension ? "移除" : actions[selected.action])}
                okButtonProps={{ autoInsertSpace: false, danger: removingExtension }}
                cancelText="取消"
                cancelButtonProps={installing ? { autoInsertSpace: false } : {}}
                confirmLoading={busy}
                onOk={() => void apply()}
                onCancel={() => {
                    if (!busy) select(undefined);
                }}
            >
                {failure && <Alert type="error" title={failure} />}
                {selected && installing && (
                    <>
                        <p className="integration-install-dialog__prompt">即将安装以下集成</p>
                        <div className="integration-install-preview">
                            <div className="integration-install-preview__card">
                                <span className="integration-package__kind">
                                    {selected.item.kind === "tool" ? "工具" : "扩展"}
                                </span>
                                <div className="integration-package__heading">
                                    <PackageIcon item={selected.item} />
                                    <div className="integration-package__identity">
                                        <div className="integration-package__title">
                                            <h3>{selected.item.name}</h3>
                                            <Tag>{selected.item.version}</Tag>
                                        </div>
                                        <span className="integration-package__publisher">
                                            {selected.item.publisher
                                                ? `${selected.item.publisher} / ${selected.item.id}`
                                                : selected.item.id}
                                        </span>
                                    </div>
                                </div>
                                <p className="integration-package__description">
                                    {selected.item.description}
                                </p>
                            </div>
                        </div>
                    </>
                )}
                {selected && !installing && (
                    <>
                        <p>
                            {selected.item.name} · {selected.item.version}
                        </p>
                        <ul>
                            {selected.item.actions.map((action) => (
                                <li key={action.id}>
                                    {action.name} · {action.description}
                                </li>
                            ))}
                        </ul>
                    </>
                )}
            </Modal>
            <Modal
                open={!!details && kind === "extension"}
                title={details?.name}
                footer={null}
                onCancel={() => setDetails(undefined)}
            >
                {details && (
                    <>
                        <p>
                            {details.publisher
                                ? `${details.publisher} / ${details.id}`
                                : details.id}{" "}
                            · {details.version}
                        </p>
                        <p>{details.description}</p>
                        {details.tags?.map((tag) => (
                            <Tag key={tag}>{tag}</Tag>
                        ))}
                        <ul>
                            {details.actions.map((action) => (
                                <li key={action.id}>
                                    {action.name} · {action.description}
                                </li>
                            ))}
                        </ul>
                    </>
                )}
            </Modal>
            {builtinDetails && (
                <ToolDetailsDrawer
                    details={builtinDetails}
                    onClose={() => setBuiltinDetails(undefined)}
                />
            )}
            {details && kind === "tool" && (
                <ToolDetailsDrawer
                    details={{
                        name: details.name,
                        identity: details.publisher
                            ? `${details.publisher} / ${details.id}`
                            : details.id,
                        description: details.description,
                        icon: details.iconPng
                            ? `data:image/png;base64,${details.iconPng}`
                            : undefined,
                        methods: details.actions.map((action) => ({
                            ...action,
                            inputSchema: {
                                required: ["text"],
                                properties: {
                                    text: {
                                        type: "string",
                                        description: "传给工具处理的文本，最多 8000 个字符。",
                                    },
                                },
                            },
                        })),
                    }}
                    disabledActions={configuredTool?.disabledActions}
                    onConfigure={configuredTool ? configureAction : undefined}
                    onClose={() => setDetails(undefined)}
                />
            )}
        </Space>
    );
}
