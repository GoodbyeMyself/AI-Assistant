/** 工具/Skill 表格行内的批准与详情按钮，文案由父组件传入。 */

import { CheckOutlined, FileSearchOutlined } from "@ant-design/icons";
import { Button, Space, Tooltip } from "antd";

export function McpRowActions({
    name,
    disabled,
    approvalHint,
    onApprove,
    onDetail,
}: {
    name: string;
    disabled: boolean;
    approvalHint: string;
    onApprove: () => void;
    onDetail: () => void;
}) {
    return (
        <Space size={4}>
            <Tooltip title={approvalHint}>
                <span>
                    <Button
                        color="primary"
                        variant="text"
                        icon={<CheckOutlined />}
                        aria-label={`审批 ${name}`}
                        disabled={disabled}
                        onClick={onApprove}
                    />
                </span>
            </Tooltip>
            <Tooltip title="查看详情">
                <Button
                    type="text"
                    icon={<FileSearchOutlined />}
                    aria-label={`查看 ${name} 详情`}
                    onClick={onDetail}
                />
            </Tooltip>
        </Space>
    );
}
