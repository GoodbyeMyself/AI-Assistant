/** 管理员查看当前部署已批准的平台工具包列表（只读）。 */

import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { TABLE_PAGINATION } from "../../config/pagination.js";
import type { AssistantApiTransport } from "@assistant/assistant-transport";
import { Tag } from "antd";

import { ResourcePanel, resourceStatus, resourceValue } from "../runtime/ResourcePanel.js";

/** 渲染管理员集成页签中的只读工具包列表。 */
export function PlatformExtensionsPanel({ transport }: { transport: AssistantApiTransport }) {
    return (
        <main id="main-content">
            <ResourcePanel
                title="平台工具"
                hideTitle
                resource="extensions"
                transport={transport}
                allowed
            >
                {(rows) => (
                    <Table
                        dataSource={rows}
                        rowKey={(row) => resourceValue(row["id"])}
                        pagination={TABLE_PAGINATION}
                        scroll={{ x: "max-content" }}
                        columns={[
                            { title: "工具包名称", dataIndex: "id", render: resourceValue },
                            { title: "版本", dataIndex: "version", render: resourceValue },
                            {
                                title: "批准状态",
                                dataIndex: "status",
                                render: (input) => (
                                    <Tag color={resourceStatus(input)}>{resourceValue(input)}</Tag>
                                ),
                            },
                            {
                                title: "工具数量",
                                dataIndex: "toolCount",
                                render: resourceValue,
                            },
                            {
                                title: "Skill 数量",
                                dataIndex: "skillCount",
                                render: resourceValue,
                            },
                        ]}
                    />
                )}
            </ResourcePanel>
        </main>
    );
}
