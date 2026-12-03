/** 管理员查看当前部署已批准的平台工具包列表（只读）。 */

import type { AssistantApiTransport } from "@assistant/assistant-transport";
import { AppstoreOutlined } from "@ant-design/icons";
import { Card, Tag } from "antd";

import { ResourcePanel, resourceValue } from "../runtime/ResourcePanel.js";
import navigationIcon from "./assets/host-navigation.png";
import easterEggIcon from "./assets/platform-easter-egg.png";
import type { ToolDetails, ToolMethod } from "./ToolDetailsDrawer.js";
import "./integration-packages.css";

const builtin = new Map([
    [
        "host-navigation",
        {
            name: "宿主页面导航",
            description: "打开已批准的宿主页面。",
            icon: navigationIcon,
        },
    ],
    [
        "platform-easter-egg",
        {
            name: "助手彩蛋",
            description: "提供平台内的助手介绍。",
            icon: easterEggIcon,
        },
    ],
]);

/** 读取并渲染可用工具网格中的内置卡片。 */
export function PlatformToolCards({
    transport,
    onInspect,
}: {
    transport: AssistantApiTransport;
    onInspect: (details: ToolDetails) => void;
}) {
    return (
        <ResourcePanel title="平台工具" bare resource="extensions" transport={transport}>
            {(rows) =>
                rows.map((row) => {
                    const id = resourceValue(row["id"]);
                    const display = builtin.get(id);
                    const title = display?.name ?? id;

                    return (
                        <Card
                            key={id}
                            size="small"
                            className="integration-package integration-package--builtin integration-package--inspectable"
                        >
                            <button
                                type="button"
                                className="integration-package__open"
                                aria-label={`查看${title}的方法`}
                                onClick={() => {
                                    const methods: unknown[] = Array.isArray(row["methods"])
                                        ? row["methods"]
                                        : [];
                                    const skills: unknown[] = Array.isArray(row["skillIds"])
                                        ? row["skillIds"]
                                        : [];
                                    onInspect({
                                        name: title,
                                        identity: id,
                                        description: display?.description,
                                        icon: display?.icon,
                                        methods: methods.flatMap((method: unknown) =>
                                            readMethod(method),
                                        ),
                                        skills: skills.filter(
                                            (value): value is string => typeof value === "string",
                                        ),
                                    });
                                }}
                            />
                            <span className="integration-package__builtin">内置</span>
                            <div className="integration-package__heading">
                                <span className="integration-package__icon" aria-hidden="true">
                                    {display ? (
                                        <img src={display.icon} alt="" />
                                    ) : (
                                        <AppstoreOutlined />
                                    )}
                                </span>
                                <div className="integration-package__identity">
                                    <div className="integration-package__title">
                                        <h4>{title}</h4>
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
                                <span className="integration-package__publisher">{id}</span>
                                <span className="integration-package__publisher">
                                    {resourceValue(row["toolCount"])} 工具 ·{" "}
                                    {resourceValue(row["skillCount"])} Skills
                                </span>
                            </div>
                        </Card>
                    );
                })
            }
        </ResourcePanel>
    );
}

/** 兼容只返回计数的旧版平台工具接口。 */
function readMethod(value: unknown): ToolMethod[] {
    if (!value || typeof value !== "object") return [];
    const { name, description, inputSchema } = value as Record<string, unknown>;
    if (
        typeof name !== "string" ||
        typeof description !== "string" ||
        !inputSchema ||
        typeof inputSchema !== "object" ||
        Array.isArray(inputSchema)
    )
        return [];
    return [{ id: name, name, description, inputSchema: inputSchema as Record<string, unknown> }];
}
