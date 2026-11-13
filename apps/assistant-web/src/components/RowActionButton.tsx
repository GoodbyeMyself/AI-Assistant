/** 表格行操作使用有语义的图标，并提供统一提示。 */
import { Button, Tooltip, type ButtonProps } from "antd";
import { forwardRef } from "react";

type RowActionButtonProps = Omit<ButtonProps, "children" | "type" | "aria-label"> & {
    label: string;
    icon: NonNullable<ButtonProps["icon"]>;
};

export const RowActionButton = forwardRef<
    HTMLButtonElement | HTMLAnchorElement,
    RowActionButtonProps
>(function RowActionButton({ label, ...props }, ref) {
    return (
        <Tooltip title={label} trigger={["hover", "focus"]}>
            <Button {...props} ref={ref} type="text" aria-label={label} />
        </Tooltip>
    );
});
