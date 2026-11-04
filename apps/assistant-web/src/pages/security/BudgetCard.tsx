/** 预算卡片模块，负责 pages/security 下的实现。 */

import { Progress } from "antd";
import type { SecurityStatus } from "@assistant/contracts";

export type BudgetScope = "platform" | "tenant" | "user";

/** 渲染预算卡片组件。 */
export function BudgetCard({
    label,
    scope,
    kind,
}: {
    label: string;
    scope: SecurityStatus["user"];
    kind: BudgetScope;
}) {
    const utilization = scope.limit > 0 ? (scope.chargedTokens / scope.limit) * 100 : 0;
    return (
        <article
            className="security-budget-card quota-summary-card"
            data-scope={kind}
            aria-label={label}
        >
            <div className="security-budget-card-heading">
                <h3>
                    <i className="quota-scope-dot" aria-hidden="true" />
                    {label}
                </h3>
                <span className="quota-summary-badge">{utilization.toFixed(1)}% 已占</span>
            </div>
            <div className="quota-summary-value">
                {scope.remaining.toLocaleString("zh-CN")}
                <span>剩余</span>
            </div>
            <Progress
                percent={Math.min(100, Math.max(0, utilization))}
                showInfo={false}
                size="small"
                strokeColor={
                    utilization >= 100 ? "var(--quota-chart-unknown)" : "var(--quota-card-accent)"
                }
            />
            <div className="quota-summary-footer">
                <span>每日额度 {scope.limit.toLocaleString("zh-CN")}</span>
                <span>{scope.calls.toLocaleString("zh-CN")} 次调用</span>
            </div>
        </article>
    );
}
