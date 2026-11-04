/** 平台扩展分页模块，负责 pages/platform-extensions 下的实现。 */

import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { TABLE_PAGINATION } from "../../config/pagination.js";
import type { AssistantApiTransport } from "@assistant/assistant-transport";
import { PageContainer } from "@ant-design/pro-components";
import { Tag } from "antd";

import { ResourcePanel, resourceStatus, resourceValue } from "../runtime/ResourcePanel.js";

/** 渲染平台扩展分页组件。 */
export function PlatformExtensionsPage({
    transport,
    isAdmin,
}: {
    transport: AssistantApiTransport;
    isAdmin: boolean;
}) {
    return (
        <PageContainer
            header={{
                title: "平台扩展",
                subTitle: "查看当前部署批准的平台扩展，需要平台管理员权限。",
            }}
        >
            <main id="main-content">
                <ResourcePanel
                    key={`extensions:${isAdmin}`}
                    title="已批准的平台扩展"
                    resource="extensions"
                    transport={transport}
                    allowed={isAdmin}
                >
                    {(rows) => (
                        <Table
                            dataSource={rows}
                            rowKey={(row) => resourceValue(row["id"])}
                            pagination={TABLE_PAGINATION}
                            scroll={{ x: "max-content" }}
                            columns={[
                                { title: "扩展名称", dataIndex: "id", render: resourceValue },
                                { title: "版本", dataIndex: "version", render: resourceValue },
                                {
                                    title: "批准状态",
                                    dataIndex: "status",
                                    render: (input) => (
                                        <Tag color={resourceStatus(input)}>
                                            {resourceValue(input)}
                                        </Tag>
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
        </PageContainer>
    );
}
