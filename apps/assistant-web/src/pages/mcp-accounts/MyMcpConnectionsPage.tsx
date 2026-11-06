/**
 * 个人自定义 MCP 已按 ADR-102 退役：入口保留受控提示，
 * 不再调用已关闭的 /mcp/personal/connections 接口，也不提供连接或审批操作。
 */

import { Alert, Typography } from "antd";
import { PageContainer } from "@ant-design/pro-components";

/** 展示退役说明；普通用户与管理员看到同一提示，连接改由平台统一登记。 */
export function MyMcpConnectionsPage() {
    return (
        <PageContainer
            header={{
                title: "我的 MCP 连接",
                subTitle: "该入口已退役",
            }}
        >
            <Alert
                type="info"
                showIcon
                message="个人自定义 MCP 已退役"
                description={
                    <Typography.Paragraph style={{ marginBottom: 0 }}>
                        连接登记、工具与 Skills 审批统一由平台管理员在“MCP 管理”中完成。
                        原有个人连接的记录仍然保留，但不再出现在运行中，也不会自动转为平台连接。
                    </Typography.Paragraph>
                }
            />
        </PageContainer>
    );
}
