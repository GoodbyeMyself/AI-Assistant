import { Navigate, Route, Routes } from "react-router-dom";

import { AppLayout } from "../layout/AppLayout.js";
import { useAppOutletContext } from "../layout/outlet-context.js";
import { AssistantChatPage } from "../pages/assistant/AssistantChatPage.js";
import { McpPage } from "../pages/mcp/McpPage.js";
import { ModelsPage } from "../pages/models/ModelsPage.js";
import { PlatformExtensionsPage } from "../pages/platform-extensions/PlatformExtensionsPage.js";
import { SessionsPage } from "../pages/sessions/SessionsPage.js";
import { TokenUsagePage } from "../pages/token-usage/TokenUsagePage.js";
import { ProtectionAuditPage } from "../pages/protection-audit/ProtectionAuditPage.js";

function AssistantRoute() {
  const { transport, profile } = useAppOutletContext();
  return <AssistantChatPage transport={transport} profileKey={profile} />;
}

function SessionsRoute() {
  const { transport } = useAppOutletContext();
  return <SessionsPage transport={transport} />;
}

function TokenUsageRoute() {
  const { transport, isAdmin } = useAppOutletContext();
  return <TokenUsagePage transport={transport} isAdmin={isAdmin} />;
}

function ProtectionAuditRoute() {
  const { transport, isAdmin } = useAppOutletContext();
  return <ProtectionAuditPage transport={transport} isAdmin={isAdmin} />;
}

function DeploymentRoute({ page }: { page: "models" | "mcp" | "extensions" }) {
  const { transport, isAdmin } = useAppOutletContext();
  if (page === "models") return <ModelsPage transport={transport} isAdmin={isAdmin} />;
  if (page === "mcp") return <McpPage transport={transport} isAdmin={isAdmin} />;
  return <PlatformExtensionsPage transport={transport} isAdmin={isAdmin} />;
}

export function App({ getAccessCredential }: { getAccessCredential?: () => string } = {}) {
  return (
    <Routes>
      <Route element={<AppLayout {...(getAccessCredential ? { getAccessCredential } : {})} />}>
        <Route path="/" element={<Navigate to="/assistant" replace />} />
        <Route path="/assistant" element={<AssistantRoute />} />
        <Route path="/sessions" element={<SessionsRoute />} />
        <Route path="/token-usage" element={<TokenUsageRoute />} />
        <Route path="/protection-audit" element={<ProtectionAuditRoute />} />
        <Route path="/models" element={<DeploymentRoute page="models" />} />
        <Route path="/mcp" element={<DeploymentRoute page="mcp" />} />
        <Route path="/platform-extensions" element={<DeploymentRoute page="extensions" />} />
        <Route path="/runtime" element={<Navigate to="/mcp" replace />} />
        <Route path="*" element={<Navigate to="/assistant" replace />} />
      </Route>
    </Routes>
  );
}
