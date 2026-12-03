/** 管理员查看当前部署已批准的平台工具包列表（只读）。 */

import type { AssistantApiTransport } from "@assistant/assistant-transport";
import { AppstoreOutlined } from "@ant-design/icons";
import { Card, Empty, Tag } from "antd";

import { ResourcePanel, resourceStatus, resourceValue } from "../runtime/ResourcePanel.js";
import navigationIcon from "./assets/host-navigation.png";
import easterEggIcon from "./assets/platform-easter-egg.png";
import "./integration-packages.css";

const builtin = new Map([
    [
        "host-navigation",
        {
            name: "宿主页面导航",
            description: "打开已批准的宿主页面。",
            icon: navigationIcon,
            tag: "导航",
        },
    ],
    [
        "platform-easter-egg",
        {
            name: "助手彩蛋",
            description: "提供平台内的助手介绍。",
            icon: easterEggIcon,
            tag: "助手",
        },
    ],
]);

/** 渲染管理员集成页签中的只读工具包列表。 */
export function PlatformExtensionsPanel({ transport }: { transport: AssistantApiTransport }) {
    return (
        <main id="main-content">
            <ResourcePanel
                title="平台工具"
                bare
                resource="extensions"
                transport={transport}
                allowed
            >
                {(rows) =>
                    rows.length === 0 ? (
                        <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="暂无已批准的内置工具"
                        />
                    ) : (
                        <div className="integration-package-grid">
                            {rows.map((row) => {
                                const id = resourceValue(row["id"]);
                                const display = builtin.get(id);

                                return (
                                    <Card key={id} size="small" className="integration-package">
                                        <div className="integration-package__heading">
                                            <span
                                                className="integration-package__icon"
                                                aria-hidden="true"
                                            >
                                                {display ? (
                                                    <img src={display.icon} alt="" />
                                                ) : (
                                                    <AppstoreOutlined />
                                                )}
                                            </span>
                                            <div className="integration-package__identity">
                                                <div className="integration-package__title">
                                                    <h4>{display?.name ?? id}</h4>
                                                    <Tag>{resourceValue(row["version"])}</Tag>
                                                </div>
                                                {display && (
                                                    <p className="integration-package__description">
                                                        {display.description}
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                        <div className="integration-package__footer">
                                            <span className="integration-package__publisher">
                                                {id}
                                            </span>
                                            <div className="integration-package__tags">
                                                <Tag>内置</Tag>
                                                {display && <Tag>{display.tag}</Tag>}
                                                <Tag color={resourceStatus(row["status"])}>
                                                    {resourceValue(row["status"])}
                                                </Tag>
                                            </div>
                                            <span className="integration-package__publisher">
                                                {resourceValue(row["toolCount"])} 工具 ·{" "}
                                                {resourceValue(row["skillCount"])} Skills
                                            </span>
                                        </div>
                                    </Card>
                                );
                            })}
                        </div>
                    )
                }
            </ResourcePanel>
        </main>
    );
}
