import { AssistantApiTransport } from "@assistant/assistant-transport";
import { AssistantBrandIcon } from "@assistant/assistant-ui";
import { ProLayout } from "@ant-design/pro-components";
import { Alert } from "antd";
import { useEffect, useMemo, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";

import { assistantAppName } from "../config/brand.js";
import { externalIdentity, profileConfig, type Profile } from "../config/identity.js";
import { normalizePathname, shellRoute } from "../config/navigation.js";
import type { AppOutletContext } from "./outlet-context.js";
import { HeaderIdentity } from "./HeaderIdentity.js";

export function AppLayout({ getAccessCredential }: { getAccessCredential?: () => string } = {}) {
  const authenticatedExternally = externalIdentity || getAccessCredential !== undefined;
  const location = useLocation();
  const [profile, setProfile] = useState<Profile>("user-a");
  const [collapsed, setCollapsed] = useState(true);
  const [identity, setIdentity] = useState<{ displayName: string; isAdmin: boolean }>();
  const [identityError, setIdentityError] = useState(false);
  useEffect(() => {
    if (!authenticatedExternally) return;
    const abort = new AbortController();
    void fetch("/api/v1/identity", {
      credentials: getAccessCredential ? "omit" : "same-origin",
      ...(getAccessCredential
        ? { headers: { authorization: `Bearer ${getAccessCredential()}` } }
        : {}),
      cache: "no-store",
      redirect: "error",
      signal: abort.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Authentication required.");
        const value = (await response.json()) as { displayName?: unknown; isAdmin?: unknown };
        if (typeof value.displayName !== "string" || typeof value.isAdmin !== "boolean")
          throw new Error("Invalid identity.");
        setIdentity({ displayName: value.displayName, isAdmin: value.isAdmin });
      })
      .catch(() => {
        if (!abort.signal.aborted) setIdentityError(true);
      });
    return () => abort.abort();
  }, [authenticatedExternally, getAccessCredential]);
  const current = profileConfig[profile];
  const transport = useMemo(
    () =>
      new AssistantApiTransport({
        getAccessCredential: () =>
          getAccessCredential?.() ?? (externalIdentity ? "" : current.token),
      }),
    [current.token, getAccessCredential],
  );
  const pathname = normalizePathname(location.pathname);
  const isChatPage = pathname === "/assistant";
  const outletContext = useMemo<AppOutletContext>(
    () => ({
      transport,
      profile,
      isAdmin: authenticatedExternally ? identity?.isAdmin === true : profile === "admin",
      selectedObject: authenticatedExternally ? undefined : current.object,
    }),
    [transport, profile, current.object, identity, authenticatedExternally],
  );

  if (authenticatedExternally && !identity)
    return (
      <Alert
        type={identityError ? "warning" : "info"}
        title={identityError ? "请先登录业务系统，再刷新此页面。" : "正在验证登录身份…"}
        action={
          identityError ? (
            <a href={String(import.meta.env["VITE_IDENTITY_LOGIN_URL"] ?? "/")}>前往登录</a>
          ) : undefined
        }
      />
    );

  return (
    <ProLayout
      className={
        isChatPage ? "assistant-web-layout assistant-web-layout--chat" : "assistant-web-layout"
      }
      title={assistantAppName}
      logo={
        <div className="assistant-web-logo" aria-hidden>
          <AssistantBrandIcon />
        </div>
      }
      layout="mix"
      fixSiderbar
      defaultCollapsed
      collapsed={collapsed}
      onCollapse={setCollapsed}
      breakpoint={false}
      location={{ pathname }}
      route={shellRoute}
      menuItemRender={(item, dom) => {
        const target = typeof item.path === "string" ? item.path : "/assistant";
        return <Link to={target}>{dom}</Link>;
      }}
      siderWidth={220}
      contentStyle={
        isChatPage
          ? { padding: 0, height: "calc(100dvh - 56px)", overflow: "hidden" }
          : {
              height: "calc(100dvh - 56px)",
              minHeight: 0,
              margin: 0,
              padding: 0,
              boxSizing: "border-box",
              overflow: "hidden",
            }
      }
      actionsRender={() => [
        <HeaderIdentity
          key="identity"
          externalIdentity={authenticatedExternally}
          identityDisplayName={identity?.displayName}
          profile={profile}
          onProfileChange={setProfile}
        />,
      ]}
    >
      <div className={isChatPage ? undefined : "assistant-web-admin-scroll"}>
        <Outlet context={outletContext} />
      </div>
    </ProLayout>
  );
}
