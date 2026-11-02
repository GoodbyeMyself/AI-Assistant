import { PlatformAccountMenu } from "../pages/accounts/PlatformAccountMenu.js";
import { sessionExpiredEvent, type PlatformUser } from "../pages/accounts/api.js";
import { RailSubmenu } from "./RailSubmenu.js";
import { SecurityAlertBanner } from "../pages/security/SecurityAlertBanner.js";
import { TraceAlertBanner } from "../pages/run-traces/TraceAlertBanner.js";
import { AssistantApiTransport } from "@assistant/assistant-transport";
import { AssistantBrandIcon } from "@assistant/assistant-ui";
import { UserOutlined } from "@ant-design/icons";
import { Button, Popover, Tooltip } from "antd";
import { useEffect, useMemo, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";

import { assistantAppName } from "../config/brand.js";
import { externalIdentity, profileConfig, type Profile } from "../config/identity.js";
import { normalizePathname, shellRoute } from "../config/navigation.js";
import type { AppOutletContext } from "./outlet-context.js";
import { HeaderIdentity } from "./HeaderIdentity.js";
import { IdentityGate } from "./IdentityGate.js";

export function AppLayout({
  getAccessCredential,
  platformUser,
}: { getAccessCredential?: () => string; platformUser?: PlatformUser } = {}) {
  const authenticatedExternally =
    Boolean(platformUser) || externalIdentity || getAccessCredential !== undefined;
  const location = useLocation();
  const [profile, setProfile] = useState<Profile>("user-a");
  const [legacyIdentity, setIdentity] = useState<{ displayName: string; isAdmin: boolean }>();
  const identity = platformUser ?? legacyIdentity;
  const [identityError, setIdentityError] = useState(false);
  useEffect(() => {
    if (!authenticatedExternally || platformUser) return;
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
  }, [authenticatedExternally, getAccessCredential, platformUser]);
  const current = profileConfig[profile];
  const transport = useMemo(
    () =>
      new AssistantApiTransport({
        getAccessCredential: () =>
          getAccessCredential?.() ?? (platformUser || externalIdentity ? "" : current.token),
        ...(platformUser
          ? {
              fetchImpl: async (input: RequestInfo | URL, init?: RequestInit) => {
                const request = new Request(
                  input instanceof Request ? input : new URL(String(input), window.location.origin),
                  init,
                );
                request.headers.delete("authorization");
                request.headers.set("x-platform-request", "1");
                const response = await fetch(request, {
                  credentials: "same-origin",
                  redirect: "error",
                });
                if (response.status === 401) window.dispatchEvent(new Event(sessionExpiredEvent));
                return response;
              },
            }
          : {}),
      }),
    [current.token, getAccessCredential, platformUser],
  );
  const pathname = normalizePathname(location.pathname);
  const isChatPage = pathname === "/assistant";
  const outletContext = useMemo<AppOutletContext>(
    () => ({
      transport,
      profile,
      isAdmin: authenticatedExternally ? identity?.isAdmin === true : profile === "admin",
      selectedObject: authenticatedExternally ? undefined : current.object,
      platformAccount: Boolean(platformUser),
    }),
    [transport, profile, current.object, identity, authenticatedExternally, platformUser],
  );

  if (authenticatedExternally && !identity) return <IdentityGate failed={identityError} />;

  return (
    <div className="assistant-desktop-shell">
      <nav className="assistant-desktop-rail" aria-label="主导航">
        <Link className="assistant-desktop-brand" to="/assistant" aria-label={assistantAppName}>
          <AssistantBrandIcon />
        </Link>
        <div className="assistant-desktop-rail-links">
          {shellRoute.routes.map((item) =>
            item.children?.length ? (
              <RailSubmenu key={item.path} item={item} />
            ) : (
              <Tooltip title={item.name} placement="right" key={item.path}>
                <NavLink
                  to={item.path}
                  className={({ isActive }) =>
                    `assistant-desktop-rail-link${isActive ? " is-active" : ""}`
                  }
                  aria-label={item.name}
                >
                  {item.icon}
                </NavLink>
              </Tooltip>
            ),
          )}
        </div>
        <Popover
          trigger="click"
          placement="rightBottom"
          content={
            platformUser ? (
              <PlatformAccountMenu user={platformUser} />
            ) : (
              <HeaderIdentity
                externalIdentity={authenticatedExternally}
                identityDisplayName={identity?.displayName}
                profile={profile}
                onProfileChange={setProfile}
              />
            )
          }
        >
          <Button
            className="assistant-desktop-account"
            type="text"
            aria-label="当前用户"
            icon={<UserOutlined />}
          />
        </Popover>
      </nav>
      <div
        className={`assistant-desktop-frame${isChatPage ? " assistant-desktop-frame--chat" : ""}`}
      >
        <div className={isChatPage ? "assistant-desktop-main" : "assistant-web-admin-scroll"}>
          {outletContext.isAdmin ? <TraceAlertBanner key={profile} transport={transport} /> : null}
          <SecurityAlertBanner key={profile} transport={transport} />
          <Outlet context={outletContext} />
        </div>
      </div>
    </div>
  );
}
