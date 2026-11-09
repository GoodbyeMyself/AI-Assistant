/** 用量筛选、分页请求及过期响应清理。 */
import { useEffect, useState } from "react";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import type { TokenUsageQuery, TokenUsageReport } from "@assistant/contracts";
import { PAGE_SIZE } from "../../config/pagination.js";

/** 用量接口错误优先展示服务端 message。 */
const errorText = (error: unknown) =>
    error instanceof AssistantApiError ? error.message : "用量加载失败，请稍后重试。";
export type Filters = {
    from: string;
    to: string;
    interval: "day" | "week" | "month";
    modelId?: string;
    userId?: string;
    source?: "conversation" | "connection-test";
};

/** 管理当前统计范围的查询及独立日期草稿。 */
export function useTokenUsageQuery(transport: AssistantApiTransport, scope: "self" | "platform") {
    const [query, setQuery] = useState<TokenUsageQuery>(() => {
        const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
        return {
            from: new Date(Date.parse(today + "T00:00:00Z") - 29 * 86400000)
                .toISOString()
                .slice(0, 10),
            to: today,
            interval: "day",
            page: 1,
            pageSize: PAGE_SIZE,
        };
    });
    const [range, setRange] = useState(() => ({ from: query.from ?? "", to: query.to ?? "" }));
    const [rangeError, setRangeError] = useState<string>();
    const [state, setState] = useState<{
        query: TokenUsageQuery;
        report?: TokenUsageReport;
        error?: string;
    }>();
    const current = state?.query === query ? state : undefined;
    const loading = current === undefined,
        report = current?.report;
    const [options, setOptions] = useState<Pick<TokenUsageReport, "modelOptions" | "userOptions">>({
        modelOptions: [],
        userOptions: [],
    });
    useEffect(() => {
        let disposed = false;
        void transport
            .getTokenUsage({ ...query, scope })
            .then((report) => {
                if (!disposed) {
                    setState({ query, report });
                    setOptions({
                        modelOptions: report.modelOptions,
                        userOptions: report.userOptions,
                    });
                }
            })
            .catch((error: unknown) => {
                if (!disposed) setState({ query, error: errorText(error) });
            });
        return () => {
            disposed = true;
        };
    }, [transport, query, scope]);

    /** 应用当前状态。 */
    const apply = (filters: Filters) =>
        setQuery({
            from: filters.from,
            to: filters.to,
            interval: filters.interval,
            ...(filters.modelId ? { modelId: filters.modelId } : {}),
            ...(filters.source ? { source: filters.source } : {}),
            page: 1,
            pageSize: PAGE_SIZE,
        });
    return {
        query,
        setQuery,
        range,
        setRange,
        rangeError,
        setRangeError,
        current,
        loading,
        report,
        options,
        apply,
    };
}
