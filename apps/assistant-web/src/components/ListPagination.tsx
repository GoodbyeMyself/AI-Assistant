/** 表格外置分页条：首页/上一页/下一页，与助手列表样式一致。 */

import { Button, Space, Typography } from "antd";
import { PAGE_SIZE } from "../config/pagination.js";

export function ListPagination({
    page,
    hasNext,
    pageSize = PAGE_SIZE,
    loading = false,
    onChange,
}: {
    page: number;
    hasNext: boolean;
    pageSize?: number;
    loading?: boolean;
    onChange: (page: number) => void;
}) {
    return (
        <nav className="assistant-list-pagination" aria-label="列表分页">
            <Typography.Text type="secondary" aria-live="polite">
                第 {page} 页 · 每页 {pageSize} 条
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
