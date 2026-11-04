/** Refresh按钮模块，负责 src/components 下的实现。 */

import { ReloadOutlined } from "@ant-design/icons";
import { Button, Tooltip, type ButtonProps } from "antd";

/** Secondary action for reloading displayed data without changing filters. */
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
