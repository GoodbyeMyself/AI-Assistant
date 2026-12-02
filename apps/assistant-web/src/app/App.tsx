/** 应用路由树：平台账号门禁、布局壳与各管理/助手页面的路径映射。 */

import { SystemSettingsPage } from "../pages/models/SystemSettingsPage.js";
import { MyMcpConnectionsPage } from "../pages/mcp-accounts/MyMcpConnectionsPage.js";
import { PlatformAccountGate } from "../pages/accounts/PlatformAccountGate.js";
import { AccountsPage } from "../pages/accounts/AccountsPage.js";
import type { PlatformUser } from "../pages/accounts/api.js";
import { QuotaOverviewPage } from "../pages/security/QuotaOverviewPage.js";
import { ProtectionRulesPage } from "../pages/security/ProtectionRulesPage.js";
import { TraceOperationsPage } from "../pages/run-traces/TraceOperationsPage.js";
import { RunFeedbackPage } from "../pages/run-traces/RunFeedbackPage.js";
import { RunTracesPage } from "../pages/run-traces/RunTracesPage.js";
import { Navigate, Route, Routes, useSearchParams } from "react-router-dom";
import { ConfigProvider } from "antd";

import { AppLayout } from "../layout/AppLayout.js";
import { useAppOutletContext } from "../layout/outlet-context.js";
import { AssistantChatPage } from "../pages/assistant/AssistantChatPage.js";
import { McpPage } from "../pages/mcp/McpPage.js";
import { IntegrationsPage } from "../pages/platform-extensions/IntegrationsPage.js";
import { TokenUsagePage } from "../pages/token-usage/TokenUsagePage.js";
import { ProtectionAuditPage } from "../pages/protection-audit/ProtectionAuditPage.js";

/** 从 Outlet 注入 transport 与 profile，供助手聊天页复用同一 API 客户端。 */
function AssistantRoute() {
    const { transport, profile, isAdmin } = useAppOutletContext();
    return <AssistantChatPage transport={transport} profileKey={profile} isAdmin={isAdmin} />;
}

/** 安全子路由：overview 与 rules 共用 Outlet 上下文，切换页时用 profile 强制重挂载。 */
function SecurityRoute({ page }: { page: "overview" | "rules" }) {
    const { transport, isAdmin, profile } = useAppOutletContext();
    return page === "overview" ? (
        <QuotaOverviewPage key={profile} transport={transport} isAdmin={isAdmin} />
    ) : (
        <ProtectionRulesPage key={profile} transport={transport} isAdmin={isAdmin} />
    );
}

/** 个人 Token 用量；管理员改走安全总览，避免与个人视图重复。 */
function TokenUsageRoute() {
    const { transport, isAdmin } = useAppOutletContext();
    if (isAdmin) return <Navigate to="/security/overview" replace />;
    return <TokenUsagePage transport={transport} isAdmin={isAdmin} />;
}

/** Run 追踪治理操作页，随 profile 变化丢弃旧 transport 下的缓存 UI。 */
function TraceOperationsRoute() {
    const { transport, isAdmin, profile } = useAppOutletContext();
    return <TraceOperationsPage key={profile} transport={transport} isAdmin={isAdmin} />;
}

/** 运行追踪只读列表，管理员与普通用户共用 transport 权限边界。 */
function RunTracesRoute() {
    const { transport, isAdmin, profile } = useAppOutletContext();
    return <RunTracesPage key={profile} transport={transport} isAdmin={isAdmin} />;
}

/** 用户反馈独立入口，仅平台管理员可访问。 */
function RunFeedbackRoute() {
    const { transport, isAdmin, profile } = useAppOutletContext();
    if (!isAdmin) return <Navigate to="/assistant" replace />;
    return <RunFeedbackPage key={profile} transport={transport} />;
}

/** 防护审计记录查询，权限由后端按当前身份过滤。 */
function ProtectionAuditRoute() {
    const { transport, isAdmin } = useAppOutletContext();
    return <ProtectionAuditPage transport={transport} isAdmin={isAdmin} />;
}

/** 按角色展示本人连接或平台 MCP 管理。 */
function McpRoute() {
    const { transport, isAdmin, platformAccount } = useAppOutletContext();

    return platformAccount && !isAdmin ? (
        <MyMcpConnectionsPage />
    ) : (
        <McpPage transport={transport} isAdmin={isAdmin} />
    );
}

/** 原模型页书签保留各配置区域的入口。 */
function LegacyModelsRoute() {
    const [params] = useSearchParams();
    const tab = params.get("tab");
    const to =
        tab === "preferences"
            ? "/settings"
            : tab === "shared"
              ? "/integrations?tab=shared"
              : "/integrations";
    return <Navigate to={to} replace />;
}

const credentialKeys = new WeakMap<() => string, number>();
let nextCredentialKey = 0;

/**
 * 根组件：可选 Bearer 凭证用于嵌入/开发宿主；
 * 凭证函数引用变化时递增 key，避免 StrictMode 下复用旧门禁状态。
 */
export function App({ getAccessCredential }: { getAccessCredential?: () => string } = {}) {
    if (getAccessCredential && !credentialKeys.has(getAccessCredential))
        credentialKeys.set(getAccessCredential, ++nextCredentialKey);
    return (
        <PlatformAccountGate
            key={getAccessCredential ? credentialKeys.get(getAccessCredential) : "platform"}
            enabled
            {...(getAccessCredential ? { getAccessCredential } : {})}
        >
            {(user) => (
                <AppRoutes
                    key={user?.id ?? "legacy"}
                    {...(getAccessCredential ? { getAccessCredential } : {})}
                    {...(user ? { platformUser: user } : {})}
                />
            )}
        </PlatformAccountGate>
    );
}

/** 已通过平台门禁后注册全部业务路由，并统一收紧表格内边距主题。 */
function AppRoutes({
    getAccessCredential,
    platformUser,
}: {
    getAccessCredential?: () => string;
    platformUser?: PlatformUser;
}) {
    return (
        <ConfigProvider
            theme={{
                components: {
                    Table: {
                        cellPaddingBlock: 8,
                        cellPaddingBlockMD: 8,
                        cellPaddingBlockSM: 6,
                    },
                },
            }}
        >
            <Routes>
                <Route
                    element={
                        <AppLayout
                            {...(getAccessCredential ? { getAccessCredential } : {})}
                            {...(platformUser ? { platformUser } : {})}
                        />
                    }
                >
                    <Route path="/" element={<Navigate to="/assistant" replace />} />
                    <Route
                        path="/my-connections"
                        element={
                            platformUser ? (
                                <MyMcpConnectionsPage />
                            ) : (
                                <Navigate to="/assistant" replace />
                            )
                        }
                    />
                    <Route
                        path="/accounts"
                        element={
                            platformUser ? (
                                <AccountsPage user={platformUser} />
                            ) : (
                                <Navigate to="/assistant" replace />
                            )
                        }
                    />
                    <Route path="/preferences" element={<Navigate to="/settings" replace />} />
                    <Route path="/assistant" element={<AssistantRoute />} />
                    <Route path="/sessions" element={<Navigate to="/run-traces" replace />} />
                    <Route path="/security" element={<Navigate to="/security/rules" replace />} />
                    <Route path="/security/overview" element={<SecurityRoute page="overview" />} />
                    <Route path="/security/rules" element={<SecurityRoute page="rules" />} />
                    <Route path="/token-usage" element={<TokenUsageRoute />} />
                    <Route path="/trace-operations" element={<TraceOperationsRoute />} />
                    <Route path="/run-traces" element={<RunTracesRoute />} />
                    <Route path="/run-feedback" element={<RunFeedbackRoute />} />
                    <Route path="/protection-audit" element={<ProtectionAuditRoute />} />
                    <Route path="/settings" element={<SystemSettingsPage />} />
                    <Route path="/models" element={<LegacyModelsRoute />} />
                    <Route path="/mcp" element={<McpRoute />} />
                    <Route path="/integrations" element={<IntegrationsPage />} />
                    <Route
                        path="/platform-extensions"
                        element={<Navigate to="/integrations?tab=extensions" replace />}
                    />
                    <Route path="/runtime" element={<Navigate to="/mcp" replace />} />
                    <Route path="*" element={<Navigate to="/assistant" replace />} />
                </Route>
            </Routes>
        </ConfigProvider>
    );
}
