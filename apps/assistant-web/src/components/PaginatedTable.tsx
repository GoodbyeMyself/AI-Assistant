/** 表格隐藏内置分页条，改用统一的 ListPagination 控件。 */

import { useEffect, useRef, useState } from "react";
import { Table, type TableProps } from "antd";
import { PAGE_SIZE } from "../config/pagination.js";
import { ListPagination } from "./ListPagination.js";

/** 统一使用表格实际页大小计算页码和导航状态。 */
export function PaginatedTable<T extends object>({
    pagination,
    dataSource = [],
    scrollRegionLabel,
    ...props
}: TableProps<T> & { scrollRegionLabel?: string }) {
    const [localPage, setLocalPage] = useState(1);
    const config = pagination === false ? undefined : pagination;
    const total = config?.total ?? dataSource.length;
    const totalPages = Math.ceil(total / PAGE_SIZE);
    const page = Math.max(1, Math.min(config?.current ?? localPage, totalPages));
    const scrollRegion = useRef<HTMLDivElement>(null);

    useEffect(() => {
        // 翻页后从新一页的表头开始浏览。
        if (scrollRegion.current) scrollRegion.current.scrollTop = 0;
    }, [page]);

    /** 受控分页走外部 onChange；否则只更新组件内 localPage。 */
    const changePage = (next: number) => {
        setLocalPage(next);
        config?.onChange?.(next, PAGE_SIZE);
    };
    const table = (
        <Table<T>
            {...props}
            dataSource={dataSource}
            pagination={
                pagination === false
                    ? false
                    : {
                          ...config,
                          current: page,
                          pageSize: PAGE_SIZE,
                          position: [],
                          onChange: changePage,
                      }
            }
            onChange={(pageInfo, filters, sorter, extra) => {
                // 排序/筛选变更时回到第一页，避免本地页码超出过滤后条数。
                if (extra.action !== "paginate" && config?.current === undefined) setLocalPage(1);
                props.onChange?.(pageInfo, filters, sorter, extra);
            }}
        />
    );

    return (
        <>
            {scrollRegionLabel ? (
                <div
                    className="assistant-table-scroll-region"
                    ref={scrollRegion}
                    role="region"
                    aria-label={scrollRegionLabel}
                    tabIndex={0}
                >
                    {table}
                </div>
            ) : (
                table
            )}
            {pagination !== false ? (
                <ListPagination
                    page={page}
                    hasNext={page < totalPages}
                    total={total}
                    loading={
                        typeof props.loading === "object"
                            ? props.loading.spinning === true
                            : props.loading === true
                    }
                    onChange={changePage}
                />
            ) : null}
        </>
    );
}
