/** 表格外置分页条：首页/上一页/下一页，与助手列表样式一致。 */

import { Button, Space, Typography } from "antd";
import { PAGE_SIZE } from "../config/pagination.js";

/** 有总数时同时展示总页数，兼容只提供下一页游标的列表。 */
export function ListPagination({
    page,
    hasNext,
    total,
    pageSize = PAGE_SIZE,
    loading = false,
    onChange,
}: {
    page: number;
    hasNext: boolean;
    total?: number | undefined;
    pageSize?: number;
    loading?: boolean;
    onChange: (page: number) => void;
}) {
    const totalPages = total === undefined ? undefined : Math.ceil(total / pageSize);
    return (
        <nav className="assistant-list-pagination" aria-label="列表分页">
            <Typography.Text type="secondary" aria-live="polite">
                {totalPages === 0
                    ? "共 0 页"
                    : `第 ${page}${totalPages === undefined ? "" : ` / ${totalPages}`} 页`}
                {" · "}每页 {pageSize} 条
            </Typography.Text>
            <Space size={8}>
                <Button size="small" disabled={loading || page === 1} onClick={() => onChange(1)}>
                    首页
                </Button>
                <Button
                    size="small"
                    disabled={loading || page === 1}
                    onClick={() => onChange(page - 1)}
                >
                    上一页
                </Button>
                <Button
                    size="small"
                    disabled={loading || !hasNext}
                    onClick={() => onChange(page + 1)}
                >
                    下一页
                </Button>
            </Space>
        </nav>
    );
}
