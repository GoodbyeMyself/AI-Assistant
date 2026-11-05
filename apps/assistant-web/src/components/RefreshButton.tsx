/** 仅图标+Tooltip 的刷新操作，不改变筛选条件，只重拉当前列表数据。 */

import { ReloadOutlined } from "@ant-design/icons";
import { Button, Tooltip, type ButtonProps } from "antd";

export function RefreshButton({
    label,
    ...props
}: Omit<ButtonProps, "children" | "icon"> & { label: string }) {
    return (
        <Tooltip title={label} trigger={["hover", "focus"]}>
            <Button type="text" {...props} aria-label={label} icon={<ReloadOutlined />} />
        </Tooltip>
    );
}
