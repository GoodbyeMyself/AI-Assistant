import { RefreshButton } from "../../components/RefreshButton.js";
import { useEffect, useState } from "react";
import { PageContainer } from "@ant-design/pro-components";
import { Alert, Skeleton, Space, Tag } from "antd";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import type { SecurityStatus, TokenUsageReport } from "@assistant/contracts";
import { BudgetComposition, UsageTrend, formatQuotaNumber } from "./UsageCharts.js";
import { BudgetCard } from "./BudgetCard.js";
import { SecurityExplanation } from "./SecurityExplanation.js";
import "./security.css";
import "./quota-overview.css";

const owners = new WeakMap<AssistantApiTransport, number>();
let nextOwner = 0;

export function QuotaOverviewPage(props: { transport: AssistantApiTransport; isAdmin: boolean }) {
  if (!owners.has(props.transport)) owners.set(props.transport, ++nextOwner);
  return (
    <QuotaOverviewManager key={`${owners.get(props.transport)}:${props.isAdmin}`} {...props} />
  );
}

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
  const [days, setDays] = useState<7 | 30>(7);
  const [report, setReport] = useState<TokenUsageReport>();
  const [trendError, setTrendError] = useState<string>();
  const [trendBusy, setTrendBusy] = useState(true);
  const [trendRefresh, setTrendRefresh] = useState(0);
  const [scopeKey, setScopeKey] = useState<"platform" | "tenant" | "user">(
    isAdmin ? "platform" : "user",
  );
  useEffect(() => {
    let disposed = false;
    const to = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const from = new Date(Date.parse(to + "T00:00:00Z") - (days - 1) * 86400000)
      .toISOString()
      .slice(0, 10);
    setTrendBusy(true);
    setTrendError(undefined);
    setReport(undefined);
    void transport
      .getTokenUsage({ from, to, interval: "day", pageSize: 1 })
      .then((value) => {
        if (!disposed) setReport(value);
      })
      .catch((e: unknown) => {
        if (!disposed)
          setTrendError(
            e instanceof AssistantApiError ? e.message : "用量趋势暂不可用，请刷新重试。",
          );
      })
      .finally(() => {
        if (!disposed) setTrendBusy(false);
      });
    return () => {
      disposed = true;
    };
  }, [transport, days, trendRefresh]);
  useEffect(() => {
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
  }, [transport]);
  const refresh = async () => {
    setBusy(true);
    setTrendRefresh((value) => value + 1);
    setError(undefined);
    try {
      setStatus(await transport.getSecurityStatus());
    } catch (e) {
      setError(e instanceof AssistantApiError ? e.message : "额度暂不可用，请重试。");
    } finally {
      setBusy(false);
    }
  };
  const scopes = status
    ? isAdmin
      ? ([
          ["整个平台", status.platform, "platform"],
          ["当前租户", status.tenant, "tenant"],
          ["我的额度", status.user, "user"],
        ] as const)
      : ([["我的额度", status.user, "user"]] as const)
    : [];
  return (
    <PageContainer
      className="security-page-container quota-overview-container"
      header={{ title: "额度概览", subTitle: "查看今日用量、剩余额度与运行情况" }}
    >
      <main id="main-content" className="security-page quota-overview-page">
        {error && <Alert type="error" showIcon title={error} />}
        {status?.alerts.map((text) => (
          <Alert key={text} type="warning" showIcon title={text} />
        ))}
        <section className="security-overview" aria-labelledby="security-overview-title">
          <div className="security-section-heading">
            <div>
              <h2 id="security-overview-title">今日用量</h2>
              <p>{status ? `${status.day} · ${status.timezone}` : "正在读取用量"}</p>
            </div>
            <Space wrap>
              {status && (
                <Tag className="security-status-tag" color={status.paused ? "orange" : "blue"}>
                  {status.paused ? "模型调用已暂停" : "允许模型调用"}
                </Tag>
              )}
              <RefreshButton
                label="刷新用量"
                loading={busy || trendBusy}
                onClick={() => void refresh()}
              />
            </Space>
          </div>
          <div className={`security-budget-grid${!isAdmin ? " security-budget-grid--self" : ""}`}>
            {status ? (
              scopes.map(
                ([label, scope, kind]) =>
                  scope && <BudgetCard key={label} label={label} scope={scope} kind={kind} />,
              )
            ) : (
              <div className="security-budget-card">
                <Skeleton active paragraph={{ rows: 3 }} />
              </div>
            )}
          </div>
        </section>
        <div className="quota-charts-grid">
          <section
            className="quota-chart-card quota-trend-panel"
            aria-labelledby="quota-trend-title"
          >
            <div className="quota-chart-heading">
              <div>
                <h2 id="quota-trend-title">Token 用量趋势</h2>
                <p>
                  {report
                    ? report.scope === "tenant"
                      ? "当前租户"
                      : "我的用量"
                    : isAdmin
                      ? "当前租户"
                      : "我的用量"}{" "}
                  · 每日供应商报告值 · 北京时间
                </p>
              </div>
              <div className="quota-range-control" aria-label="趋势时间范围">
                {([7, 30] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={days === value}
                    onClick={() => setDays(value)}
                  >
                    近 {value} 天
                  </button>
                ))}
              </div>
            </div>
            <div className="quota-trend-summary">
              <div>
                <strong>{report ? formatQuotaNumber(report.totals.totalTokens) : "—"}</strong>
                <span>已报告 Token</span>
              </div>
              <div className="quota-series-legend">
                <span>
                  <i className="is-input" />
                  输入
                </span>
                <span>
                  <i className="is-output" />
                  输出
                </span>
              </div>
            </div>
            {trendError ? (
              <Alert type="warning" showIcon title={trendError} />
            ) : trendBusy ? (
              <div className="quota-chart-loading">
                <Skeleton active paragraph={{ rows: 5 }} />
              </div>
            ) : report ? (
              <UsageTrend rows={report.trend} />
            ) : null}
            <div className="quota-chart-footer">
              <span>仅统计已报告值，未知用量不按 0 Token 计量。</span>
              {report && (
                <span>
                  {formatQuotaNumber(report.totals.calls)} 次调用 ·{" "}
                  {formatQuotaNumber(report.totals.unknownCalls)} 次用量未知
                </span>
              )}
            </div>
          </section>
          <section
            className="quota-chart-card quota-composition-panel"
            aria-labelledby="quota-composition-title"
          >
            <div className="quota-chart-heading">
              <div>
                <h2 id="quota-composition-title">额度占用构成</h2>
                <p>每日安全额度与剩余空间</p>
              </div>
            </div>
            {status && (
              <>
                {isAdmin && (
                  <div className="quota-scope-control" aria-label="额度构成范围">
                    {(
                      [
                        ["platform", "平台"],
                        ["tenant", "租户"],
                        ["user", "我的"],
                      ] as const
                    )
                      .filter(([key]) => status[key] !== undefined)
                      .map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={scopeKey === key}
                          onClick={() => setScopeKey(key)}
                        >
                          {label}
                        </button>
                      ))}
                  </div>
                )}
                <BudgetComposition scope={status[scopeKey] ?? status.user} />
              </>
            )}
            {!status && <Skeleton active paragraph={{ rows: 5 }} />}
            <div className="quota-chart-footer">实际 Token、预留和未知占额共同消耗额度。</div>
          </section>
        </div>
        {status && (
          <section className="quota-activity-grid" aria-label="当前运行情况">
            <article>
              <span>我的运行</span>
              <strong>
                {status.activeUserRuns}
                <small>个</small>
              </strong>
              <p>当前正在执行的任务</p>
            </article>
            {status.activePlatformRuns !== undefined && (
              <article>
                <span>平台运行</span>
                <strong>
                  {status.activePlatformRuns}
                  <small>个</small>
                </strong>
                <p>整个平台当前执行数量</p>
              </article>
            )}
            <article>
              <span>我的请求拦截</span>
              <strong>
                {formatQuotaNumber(status.rejectedRequests)}
                <small>次</small>
              </strong>
              <p>本进程累计，重启后重新计数</p>
            </article>
          </section>
        )}
        <SecurityExplanation />
      </main>
    </PageContainer>
  );
}
