/** App模块，负责 src/app 下的实现。 */

import { MyMcpConnectionsPage } from "../pages/mcp-accounts/MyMcpConnectionsPage.js";
import { PlatformAccountGate } from "../pages/accounts/PlatformAccountGate.js";
import { AccountsPage } from "../pages/accounts/AccountsPage.js";
import type { PlatformUser } from "../pages/accounts/api.js";
import { QuotaOverviewPage } from "../pages/security/QuotaOverviewPage.js";
import { ProtectionRulesPage } from "../pages/security/ProtectionRulesPage.js";
import { TraceOperationsPage } from "../pages/run-traces/TraceOperationsPage.js";
import { RunTracesPage } from "../pages/run-traces/RunTracesPage.js";
import { Navigate, Route, Routes } from "react-router-dom";
import { ConfigProvider } from "antd";

import { AppLayout } from "../layout/AppLayout.js";
import { useAppOutletContext } from "../layout/outlet-context.js";
import { AssistantChatPage } from "../pages/assistant/AssistantChatPage.js";
import { McpPage } from "../pages/mcp/McpPage.js";
import { ModelsPage } from "../pages/models/ModelsPage.js";
import { PlatformExtensionsPage } from "../pages/platform-extensions/PlatformExtensionsPage.js";
import { SessionsPage } from "../pages/sessions/SessionsPage.js";
import { TokenUsagePage } from "../pages/token-usage/TokenUsagePage.js";
import { ProtectionAuditPage } from "../pages/protection-audit/ProtectionAuditPage.js";

/** 渲染助手路由组件。 */
function AssistantRoute() {
    const { transport, profile } = useAppOutletContext();
    return <AssistantChatPage transport={transport} profileKey={profile} />;
}

/** 渲染会话路由组件。 */
function SessionsRoute() {
    const { transport } = useAppOutletContext();
    return <SessionsPage transport={transport} />;
}

/** 渲染安全路由组件。 */
function SecurityRoute({ page }: { page: "overview" | "rules" }) {
    const { transport, isAdmin, profile } = useAppOutletContext();
    return page === "overview" ? (
        <QuotaOverviewPage key={profile} transport={transport} isAdmin={isAdmin} />
    ) : (
        <ProtectionRulesPage key={profile} transport={transport} isAdmin={isAdmin} />
    );
}

/** 渲染令牌用量路由组件。 */
function TokenUsageRoute() {
    const { transport, isAdmin } = useAppOutletContext();
    if (isAdmin) return <Navigate to="/security/overview" replace />;
    return <TokenUsagePage transport={transport} isAdmin={isAdmin} />;
}

/** 渲染追踪操作路由组件。 */
function TraceOperationsRoute() {
    const { transport, isAdmin, profile } = useAppOutletContext();
    return <TraceOperationsPage key={profile} transport={transport} isAdmin={isAdmin} />;
}

/** 运行追踪路由。 */
function RunTracesRoute() {
    const { transport, isAdmin } = useAppOutletContext();
    return <RunTracesPage transport={transport} isAdmin={isAdmin} />;
}

/** 渲染防护审计路由组件。 */
function ProtectionAuditRoute() {
    const { transport, isAdmin } = useAppOutletContext();
    return <ProtectionAuditPage transport={transport} isAdmin={isAdmin} />;
}

/** 渲染Deployment路由组件。 */
function DeploymentRoute({ page }: { page: "models" | "mcp" | "extensions" }) {
    const { transport, isAdmin, platformAccount } = useAppOutletContext();
    if (page === "models") return <ModelsPage transport={transport} isAdmin={isAdmin} />;
    if (page === "mcp")
        return platformAccount && !isAdmin ? (
            <MyMcpConnectionsPage isAdmin={false} />
        ) : (
            <McpPage transport={transport} isAdmin={isAdmin} />
        );
    return <PlatformExtensionsPage transport={transport} isAdmin={isAdmin} />;
}

const credentialKeys = new WeakMap<() => string, number>();
let nextCredentialKey = 0;

/** 渲染App组件。 */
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

/** 渲染App路由组件。 */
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
                                <MyMcpConnectionsPage isAdmin={platformUser.isAdmin} />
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
                    <Route path="/assistant" element={<AssistantRoute />} />
                    <Route path="/sessions" element={<SessionsRoute />} />
                    <Route path="/security" element={<Navigate to="/security/rules" replace />} />
                    <Route path="/security/overview" element={<SecurityRoute page="overview" />} />
                    <Route path="/security/rules" element={<SecurityRoute page="rules" />} />
                    <Route path="/token-usage" element={<TokenUsageRoute />} />
                    <Route path="/trace-operations" element={<TraceOperationsRoute />} />
                    <Route path="/run-traces" element={<RunTracesRoute />} />
                    <Route path="/protection-audit" element={<ProtectionAuditRoute />} />
                    <Route path="/models" element={<DeploymentRoute page="models" />} />
                    <Route path="/mcp" element={<DeploymentRoute page="mcp" />} />
                    <Route
                        path="/platform-extensions"
                        element={<DeploymentRoute page="extensions" />}
                    />
                    <Route path="/runtime" element={<Navigate to="/mcp" replace />} />
                    <Route path="*" element={<Navigate to="/assistant" replace />} />
                </Route>
            </Routes>
        </ConfigProvider>
    );
}
