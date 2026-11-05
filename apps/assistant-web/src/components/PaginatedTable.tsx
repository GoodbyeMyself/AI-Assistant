/** 表格隐藏内置分页条，改用统一的 ListPagination 控件。 */

import { useState } from "react";
import { Table, type TableProps } from "antd";
import { PAGE_SIZE } from "../config/pagination.js";
import { ListPagination } from "./ListPagination.js";

export function PaginatedTable<T extends object>({
    pagination,
    dataSource = [],
    ...props
}: TableProps<T>) {
    const [localPage, setLocalPage] = useState(1);
    const config = pagination === false ? undefined : pagination;
    const total = config?.total ?? dataSource.length;
    const page = Math.max(
        1,
        Math.min(config?.current ?? localPage, Math.max(1, Math.ceil(total / PAGE_SIZE))),
    );

    /** 受控分页走外部 onChange；否则只更新组件内 localPage。 */
    const changePage = (next: number) => {
        setLocalPage(next);
        config?.onChange?.(next, PAGE_SIZE);
    };
    return (
        <>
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
                    if (extra.action !== "paginate" && config?.current === undefined)
                        setLocalPage(1);
                    props.onChange?.(pageInfo, filters, sorter, extra);
                }}
            />
            {pagination !== false ? (
                <ListPagination
                    page={page}
                    hasNext={page * PAGE_SIZE < total}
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
