/** 工具/Skill 表格行内的批准与详情按钮，文案由父组件传入。 */

import { CheckOutlined, CloseOutlined, FileSearchOutlined } from "@ant-design/icons";
import { Button, Space, Tooltip } from "antd";

export function McpRowActions({
    name,
    disabled,
    approvalHint,
    onApprove,
    onDetail,
    revoke = false,
}: {
    name: string;
    disabled: boolean;
    approvalHint: string;
    onApprove?: () => void;
    onDetail: () => void;
    revoke?: boolean;
}) {
    return (
        <Space size={4}>
            {onApprove && (
                <Tooltip title={approvalHint}>
                    <span>
                        <Button
                            color={revoke ? "danger" : "primary"}
                            variant="text"
                            icon={revoke ? <CloseOutlined /> : <CheckOutlined />}
                            aria-label={`${revoke ? "撤销" : "批准"} ${name}`}
                            disabled={disabled}
                            onClick={onApprove}
                        />
                    </span>
                </Tooltip>
            )}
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
