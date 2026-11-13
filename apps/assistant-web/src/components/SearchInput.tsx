import { SearchOutlined } from "@ant-design/icons";
import { Input, type GetProps } from "antd";

/** 统一搜索图标、清空入口和查询按钮。 */
export function SearchInput(
    props: Omit<GetProps<typeof Input.Search>, "prefix" | "enterButton" | "allowClear">,
) {
    return (
        <Input.Search
            {...props}
            prefix={<SearchOutlined aria-hidden />}
            allowClear
            enterButton="查询"
        />
    );
}
