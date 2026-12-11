/** 仅图标+Tooltip 的刷新操作，不改变筛选条件，只重拉当前列表数据。 */

import { IconFont } from "@assistant/assistant-ui";
import { Button, Tooltip, type ButtonProps } from "antd";

export function RefreshButton({
    label,
    ...props
}: Omit<ButtonProps, "children" | "icon"> & { label: string }) {
    return (
        <Tooltip title={label} trigger={["hover", "focus"]}>
            <Button type="text" {...props} aria-label={label} icon={<IconFont name="refresh" />} />
        </Tooltip>
    );
}
