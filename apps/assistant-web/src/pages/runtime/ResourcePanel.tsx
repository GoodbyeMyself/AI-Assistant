/** 资源面板模块，负责 pages/runtime 下的实现。 */

import { RefreshButton } from "../../components/RefreshButton.js";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import { ProCard } from "@ant-design/pro-components";
import { Alert, Empty, Space, Spin } from "antd";
import { useEffect, useState, type ReactNode } from "react";

type Resource = "servers" | "tools" | "extensions";
type Row = Record<string, unknown>;

/** 提供值。 */
function value(input: unknown): string {
    return typeof input === "string" || typeof input === "number" || typeof input === "boolean"
        ? String(input)
        : "—";
}

/** Each panel owns its request; identity changes immediately hide stale privileged data. */
export function ResourcePanel({
    title,
    resource,
    transport,
    allowed = true,
    children,
}: {
    title: string;
    resource: Resource;
    transport: AssistantApiTransport;
    allowed?: boolean;
    children: (rows: Row[]) => ReactNode;
}) {
    const [revision, setRevision] = useState(0);
    const [state, setState] = useState<{
        owner: AssistantApiTransport;
        revision: number;
        rows: Row[];
        error?: string;
        updatedAt?: string;
    }>();
    const current = state?.owner === transport && state.revision === revision ? state : undefined;
    const loading = allowed && current === undefined;
    useEffect(() => {
        if (!allowed) return;
        let disposed = false;

        /** 加载当前状态。 */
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
                        revision,
                        rows: result.items,
                        updatedAt: new Date().toLocaleString(),
                    });
            } catch (error: unknown) {
                if (!disposed)
                    setState({
                        owner: transport,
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
            title={title}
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
                <Alert
                    type="info"
                    showIcon
                    title="需要平台管理员权限"
                    description="当前身份不能查看此区域，请使用有权限的管理员身份。"
                />
            ) : loading ? (
                <div role="status" aria-label={`正在加载${title}`}>
                    <Spin />
                    <span> 正在加载…</span>
                </div>
            ) : current?.error ? (
                <Alert role="alert" type="error" showIcon title={current.error} />
            ) : current?.rows.length === 0 ? (
                <Empty description="当前部署未返回相关配置" />
            ) : (
                children(current?.rows ?? [])
            )}
        </ProCard>
    );
}

/** 提供资源状态。 */
export function resourceStatus(input: unknown) {
    const known = input === "ready" || input === "approved";
    return known ? "green" : "gold";
}

/** 提供资源值。 */
export function resourceValue(input: unknown): string {
    return value(input);
}
