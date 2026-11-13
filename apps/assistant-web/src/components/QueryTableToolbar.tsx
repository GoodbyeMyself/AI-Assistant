import type { ReactNode } from "react";
import { Flex } from "antd";

/** 筛选条件靠左，表格操作靠右，空间不足时换行。 */
export function QueryTableToolbar({
    filters,
    actions,
}: {
    filters?: ReactNode;
    actions?: ReactNode;
}) {
    return (
        <Flex gap={8} align="center" wrap="wrap" className="query-table-toolbar">
            {filters && (
                <Flex gap={12} align="center" wrap="wrap">
                    {filters}
                </Flex>
            )}
            {actions && (
                <Flex gap={8} align="center" wrap="wrap" style={{ marginInlineStart: "auto" }}>
                    {actions}
                </Flex>
            )}
        </Flex>
    );
}
