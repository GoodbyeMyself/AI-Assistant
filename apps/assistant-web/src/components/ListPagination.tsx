/** 列表分页模块，负责 src/components 下的实现。 */

import { Button, Space, Typography } from "antd";
import { PAGE_SIZE } from "../config/pagination.js";

/** 列出分页。 */
export function ListPagination({
    page,
    hasNext,
    loading = false,
    onChange,
}: {
    page: number;
    hasNext: boolean;
    loading?: boolean;
    onChange: (page: number) => void;
}) {
    return (
        <nav className="assistant-list-pagination" aria-label="列表分页">
            <Typography.Text type="secondary" aria-live="polite">
                第 {page} 页 · 每页 {PAGE_SIZE} 条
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
