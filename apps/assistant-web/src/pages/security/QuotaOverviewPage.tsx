/** 管理员额度概览：平台/租户/用户预算卡片与近期用量趋势。 */

import { FloatingNotice } from "@assistant/assistant-ui";

import { OperationFeedback } from "@assistant/assistant-ui";
import { TokenUsageStatistics } from "../token-usage/TokenUsagePage.js";
import { RefreshButton } from "../../components/RefreshButton.js";
import { useEffect, useState } from "react";
import { PageContainer } from "@ant-design/pro-components";
import { Skeleton, Space } from "antd";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import type { SecurityStatus } from "@assistant/contracts";
import { BudgetCard } from "./BudgetCard.js";
import { SecurityExplanation } from "./SecurityExplanation.js";
import "./security.css";
import "./quota-overview.css";

const owners = new WeakMap<AssistantApiTransport, number>();
let nextOwner = 0;

/** 为 transport 分配稳定 key，避免 React 在父级重渲染时错误复用子树状态。 */
export function QuotaOverviewPage(props: { transport: AssistantApiTransport; isAdmin: boolean }) {
    if (!owners.has(props.transport)) owners.set(props.transport, ++nextOwner);
    return (
        <QuotaOverviewManager key={`${owners.get(props.transport)}:${props.isAdmin}`} {...props} />
    );
}

/** 拉取 SecurityStatus、展示 BudgetCard，并嵌入 Token 用量统计区块。 */
function QuotaOverviewManager({
    transport,
    isAdmin,
}: {
    transport: AssistantApiTransport;
    isAdmin: boolean;
}) {
    const [status, setStatus] = useState<SecurityStatus>();
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        if (!isAdmin) return;
        let disposed = false;
        void transport
            .getSecurityStatus()
            .then((value) => {
                if (!disposed) setStatus(value);
            })
            .catch((e: unknown) => {
                if (!disposed)
                    setError(e instanceof AssistantApiError ? e.message : "额度暂不可用，请重试。");
            });
        return () => {
            disposed = true;
        };
    }, [transport, isAdmin]);

    /** 用户点击刷新时重新拉取额度快照，覆盖轮询/初次加载失败。 */
    const refresh = async () => {
        setBusy(true);
        setError(undefined);
        try {
            setStatus(await transport.getSecurityStatus());
        } catch (e) {
            setError(e instanceof AssistantApiError ? e.message : "额度暂不可用，请重试。");
        } finally {
            setBusy(false);
        }
    };
    const platform = isAdmin ? status?.platform : undefined;
    if (!isAdmin) {
        return (
            <PageContainer header={{ title: "额度概览" }}>
                <FloatingNotice
                    type="info"
                    showIcon
                    title="平台额度概览需要管理员权限"
                    description="个人 Token 使用记录请前往 Token 用量。"
                />
            </PageContainer>
        );
    }
    return (
        <PageContainer
            className="security-page-container quota-overview-container"
            header={{ title: "额度概览" }}
        >
            <main id="main-content" className="security-page quota-overview-page">
                {error && <OperationFeedback content={error} />}
                {status?.paused && (
                    <FloatingNotice type="warning" showIcon title="模型调用已暂停" />
                )}
                {status && !platform && (
                    <OperationFeedback
                        type="warning"
                        content="平台额度数据暂不可用，请刷新重试。"
                    />
                )}
                <TokenUsageStatistics
                    transport={transport}
                    scope="platform"
                    overview={
                        <section
                            className="security-overview"
                            aria-labelledby="security-overview-title"
                        >
                            <div className="security-section-heading">
                                <div>
                                    <h2 id="security-overview-title">今日资源概况</h2>
                                    <p>
                                        {status
                                            ? `${status.day} · ${status.timezone}`
                                            : "正在读取用量"}
                                    </p>
                                </div>
                                <Space wrap>
                                    {status?.activePlatformRuns !== undefined && (
                                        <span className="quota-running-count">
                                            运行中 {status.activePlatformRuns}
                                        </span>
                                    )}
                                    <RefreshButton
                                        label="刷新用量"
                                        loading={busy}
                                        onClick={() => void refresh()}
                                    />
                                </Space>
                            </div>
                            <div className="quota-today-layout">
                                <div className="quota-platform-budget">
                                    {platform ? (
                                        <>
                                            <BudgetCard
                                                label="平台共享 · 剩余可用 Token"
                                                scope={platform}
                                                kind="platform"
                                            />
                                            <p className="quota-budget-note">
                                                剩余额度供全平台共享，实际用量、在途预留与未知占额共同消耗额度。
                                            </p>
                                        </>
                                    ) : !error && !status ? (
                                        <Skeleton active paragraph={{ rows: 3 }} />
                                    ) : null}
                                </div>
                                {platform && (
                                    <section
                                        className="quota-snapshot-grid"
                                        aria-label="今日资源统计"
                                    >
                                        {[
                                            {
                                                label: "实际消耗",
                                                value: platform.actualTokens,
                                                note: "已记录的 Token 用量",
                                                accent: true,
                                            },
                                            {
                                                label: "模型调用",
                                                value: platform.calls,
                                                note: "今日平台模型调用次数",
                                                accent: false,
                                            },
                                            {
                                                label: "在途预留",
                                                value: platform.reservedTokens,
                                                note: "运行结束后按实际结算",
                                                accent: false,
                                            },
                                            {
                                                label: "未知占额",
                                                value: platform.unknownTokens,
                                                note: "用量未确认，暂时保留额度",
                                                accent: false,
                                            },
                                        ].map((metric) => (
                                            <article
                                                key={metric.label}
                                                className={
                                                    metric.accent
                                                        ? "quota-snapshot quota-snapshot--primary"
                                                        : "quota-snapshot"
                                                }
                                            >
                                                <h3>{metric.label}</h3>
                                                <strong>
                                                    {metric.value.toLocaleString("zh-CN")}
                                                </strong>
                                                <p>{metric.note}</p>
                                            </article>
                                        ))}
                                    </section>
                                )}
                            </div>
                        </section>
                    }
                />
                <details className="quota-measurement-details">
                    <summary>额度与用量说明</summary>
                    <p>
                        今日额度按安全账本时区计量，包含实际
                        Token、在途预留与未知占额；下方趋势和明细按所选日期查询供应商报告用量。两者统计范围不同。
                    </p>
                    <SecurityExplanation />
                </details>
            </main>
        </PageContainer>
    );
}
