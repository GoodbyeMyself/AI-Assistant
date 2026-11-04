/** PaginatedTable模块，负责 src/components 下的实现。 */

import { useState } from "react";
import { Table, type TableProps } from "antd";
import { PAGE_SIZE } from "../config/pagination.js";
import { ListPagination } from "./ListPagination.js";

/** Local and server-paged tables share the same navigation controls. */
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

    /** 提供change分页。 */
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
