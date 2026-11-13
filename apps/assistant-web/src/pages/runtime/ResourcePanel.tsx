/** 运行时资源只读面板：按 resource 调用不同 list API，身份切换时丢弃旧 rows。 */

import { FloatingNotice } from "@assistant/assistant-ui";

import { OperationFeedback } from "@assistant/assistant-ui";
import { RefreshButton } from "../../components/RefreshButton.js";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import { ProCard } from "@ant-design/pro-components";
import { Empty, Space, Spin } from "antd";
import { useEffect, useState, type ReactNode } from "react";

type Resource = "servers" | "tools" | "extensions";
type Row = Record<string, unknown>;

/** 将表格单元格原始值格式化为展示字符串。 */
function value(input: unknown): string {
    return typeof input === "string" || typeof input === "number" || typeof input === "boolean"
        ? String(input)
        : "—";
}

export function ResourcePanel({
    title,
    hideTitle = false,
    resource,
    transport,
    allowed = true,
    children,
}: {
    title: string;
    hideTitle?: boolean;
    resource: Resource;
    transport: AssistantApiTransport;
    allowed?: boolean;
    children: (rows: Row[]) => ReactNode;
}) {
    const [revision, setRevision] = useState(0);
    const [state, setState] = useState<{
        owner: AssistantApiTransport;
        resource: Resource;
        revision: number;
        rows: Row[];
        error?: string;
        updatedAt?: string;
    }>();
    const visible = state?.owner === transport && state.resource === resource ? state : undefined;
    const current = visible?.revision === revision ? visible : undefined;
    const loading = allowed && current === undefined;

    useEffect(() => {
        if (!allowed) return;

        let disposed = false;

        /** 按 revision 触发重新拉取；owner+revision 匹配才展示，防止 transport 切换串数据。 */
        const load = async () => {
            try {
                const result =
                    resource === "servers"
                        ? await transport.listMcpServers()
                        : resource === "tools"
                          ? await transport.listMcpTools()
                          : await transport.listPlatformExtensions();
                if (!disposed)
                    setState({
                        owner: transport,
                        resource,
                        revision,
                        rows: result.items,
                        updatedAt: new Date().toLocaleString(),
                    });
            } catch (error: unknown) {
                if (!disposed)
                    setState({
                        owner: transport,
                        resource,
                        revision,
                        rows: [],
                        error:
                            error instanceof AssistantApiError
                                ? `${error.message}（${error.code}）`
                                : "数据加载失败，请稍后重试。",
                    });
            }
        };
        void load();
        return () => {
            disposed = true;
        };
    }, [allowed, resource, revision, transport]);
    return (
        <ProCard
            title={hideTitle ? undefined : title}
            extra={
                allowed ? (
                    <Space wrap>
                        {current?.updatedAt && (
                            <span className="assistant-web-read-time">
                                最近读取：{current.updatedAt}
                            </span>
                        )}
                        <RefreshButton
                            label={`刷新${title}`}
                            loading={loading}
                            onClick={() => setRevision((n) => n + 1)}
                        />
                    </Space>
                ) : undefined
            }
        >
            {!allowed ? (
                <FloatingNotice
                    type="info"
                    showIcon
                    title="需要平台管理员权限"
                    description="当前身份不能查看此区域，请使用有权限的管理员身份。"
                />
            ) : loading && !visible ? (
                <div role="status" aria-label={`正在加载${title}`}>
                    <Spin />
                    <span> 正在加载…</span>
                </div>
            ) : current?.error ? (
                <OperationFeedback content={current.error} />
            ) : current?.rows.length === 0 ? (
                <Empty description="当前部署未返回相关配置" />
            ) : (
                <Spin spinning={loading}>{children(visible?.rows ?? [])}</Spin>
            )}
        </ProCard>
    );
}

/** 已知就绪/已批准状态用绿色，其余待处理状态用金色 Tag。 */
export function resourceStatus(input: unknown) {
    const known = input === "ready" || input === "approved";
    return known ? "green" : "gold";
}

/** 导出与表格列共用的单元格格式化。 */
export function resourceValue(input: unknown): string {
    return value(input);
}
