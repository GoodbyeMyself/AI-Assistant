import { PlusOutlined } from "@ant-design/icons";
import { Button, type ButtonProps } from "antd";

/** 新增、创建和添加操作的统一按钮。 */
export function CreateButton(props: Omit<ButtonProps, "type" | "icon">) {
    return <Button {...props} type="primary" icon={<PlusOutlined aria-hidden />} />;
}
