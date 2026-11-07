/** 桌面壳布局：侧栏导航、身份解析、API transport 与子路由 Outlet 上下文。 */

import { PlatformAccountMenu } from "../pages/accounts/PlatformAccountMenu.js";
import { sessionExpiredEvent, type PlatformUser } from "../pages/accounts/api.js";
import { RailSubmenu } from "./RailSubmenu.js";
import { SecurityAlertBanner } from "../pages/security/SecurityAlertBanner.js";
import { TraceAlertBanner } from "../pages/run-traces/TraceAlertBanner.js";
import { AssistantApiTransport } from "@assistant/assistant-transport";
import { AssistantBrandIcon } from "@assistant/assistant-ui";
import { UserOutlined } from "@ant-design/icons";
import { Button, Popover, Tooltip } from "antd";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation } from "react-router-dom";

import { assistantAppName } from "../config/brand.js";
import { normalizePathname, visibleNavigation, ADMIN_PAGE_PATHS } from "../config/navigation.js";
import type { AppOutletContext } from "./outlet-context.js";
import { IdentityGate } from "./IdentityGate.js";

export function AppLayout({
    getAccessCredential,
    platformUser,
}: { getAccessCredential?: () => string; platformUser?: PlatformUser } = {}) {
    const location = useLocation();
    const [legacyIdentity, setIdentity] = useState<{
        id: string;
        displayName: string;
        isAdmin: boolean;
        source: typeof getAccessCredential;
    }>();
    const identity =
        platformUser ??
        (legacyIdentity?.source === getAccessCredential ? legacyIdentity : undefined);
    const [identityError, setIdentityError] = useState(false);
    const [accountMenuOpen, setAccountMenuOpen] = useState(false);

    // 无平台用户时走 /identity；Bearer 模式不带 Cookie，须与当前 credential 来源绑定。
    useEffect(() => {
        if (platformUser) return;
        setIdentityError(false);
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
                const value = (await response.json()) as {
                    id?: unknown;
                    displayName?: unknown;
                    isAdmin?: unknown;
                };
                if (
                    typeof value.id !== "string" ||
                    typeof value.displayName !== "string" ||
                    typeof value.isAdmin !== "boolean"
                )
                    throw new Error("Invalid identity.");
                if (!abort.signal.aborted)
                    setIdentity({
                        id: value.id,
                        displayName: value.displayName,
                        isAdmin: value.isAdmin,
                        source: getAccessCredential,
                    });
            })
            .catch(() => {
                if (!abort.signal.aborted) setIdentityError(true);
            });
        return () => abort.abort();
    }, [getAccessCredential, platformUser]);

    // 平台账号会话用 Cookie + x-platform-request；legacy 仍可通过 Bearer 调 API。
    const transport = useMemo(
        () =>
            new AssistantApiTransport({
                getAccessCredential: () => getAccessCredential?.() ?? "",
                ...(platformUser
                    ? {
                          fetchImpl: async (input: RequestInfo | URL, init?: RequestInit) => {
                              const request = new Request(
                                  input instanceof Request
                                      ? input
                                      : new URL(String(input), window.location.origin),
                                  init,
                              );
                              request.headers.delete("authorization");
                              request.headers.set("x-platform-request", "1");
                              const response = await fetch(request, {
                                  credentials: "same-origin",
                                  redirect: "error",
                              });
                              if (response.status === 401)
                                  window.dispatchEvent(new Event(sessionExpiredEvent));
                              return response;
                          },
                      }
                    : {}),
            }),
        [getAccessCredential, platformUser],
    );
    const pathname = normalizePathname(location.pathname);
    const isChatPage = pathname === "/assistant";
    const outletContext = useMemo<AppOutletContext>(
        () => ({
            transport,
            profile: platformUser?.id ?? legacyIdentity?.id ?? "authenticated",
            isAdmin: identity?.isAdmin === true,
            selectedObject: undefined,
            platformAccount: Boolean(platformUser),
        }),
        [transport, identity, platformUser, legacyIdentity?.id],
    );

    if (!identity) return <IdentityGate failed={identityError} />;

    // 非管理员直接访问管理路径时回退到助手，避免仅 UI 隐藏而后端仍可调。
    if (!outletContext.isAdmin && ADMIN_PAGE_PATHS.has(pathname))
        return <Navigate to="/assistant" replace />;

    // 额度入口由原可见菜单选取，只调整位置，不扩大普通用户的管理权限。
    const navigation = visibleNavigation(outletContext.isAdmin, Boolean(platformUser));
    const usagePath = outletContext.isAdmin ? "/security/overview" : "/token-usage";
    const usageNavigation = navigation.find((item) => item.path === usagePath);

    return (
        <div className="assistant-desktop-shell">
            <nav className="assistant-desktop-rail" aria-label="主导航">
                <Link
                    className="assistant-desktop-brand"
                    to="/assistant"
                    aria-label={assistantAppName}
                >
                    <AssistantBrandIcon />
                </Link>
                <div className="assistant-desktop-rail-links">
                    {navigation
                        .filter((item) => item.path !== usagePath)
                        .map((item) =>
                            item.children?.length ? (
                                <RailSubmenu key={item.path} item={item} />
                            ) : (
                                <Fragment key={item.path}>
                                    {item.path === "/models" && (
                                        <hr className="assistant-desktop-rail-divider" />
                                    )}
                                    <Tooltip title={item.name} placement="right">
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
                                </Fragment>
                            ),
                        )}
                </div>
                {usageNavigation && (
                    <Tooltip title={usageNavigation.name} placement="right">
                        <Link
                            to={usageNavigation.path}
                            className="assistant-desktop-rail-link assistant-usage-entry"
                            aria-label={usageNavigation.name}
                        >
                            <svg
                                width="24"
                                height="24"
                                viewBox="0 0 24 24"
                                fill="none"
                                aria-hidden="true"
                            >
                                <circle
                                    cx="12"
                                    cy="12"
                                    r="9"
                                    stroke="currentColor"
                                    strokeOpacity="0.18"
                                    strokeWidth="1.6"
                                />
                                <path
                                    d="M5.1 6.2A9 9 0 0 0 12 21"
                                    stroke="currentColor"
                                    strokeWidth="1.6"
                                    strokeLinecap="round"
                                />
                                <path
                                    d="m12 7 4 5-4 5-4-5 4-5Z"
                                    fill="currentColor"
                                    fillOpacity="0.3"
                                />
                                <circle
                                    cx="7.4"
                                    cy="4.3"
                                    r="1.2"
                                    fill="var(--assistant-brand, #1677ff)"
                                />
                            </svg>
                        </Link>
                    </Tooltip>
                )}
                <Popover
                    rootClassName="assistant-account-popover"
                    arrow={false}
                    open={accountMenuOpen}
                    onOpenChange={setAccountMenuOpen}
                    trigger="click"
                    placement="rightBottom"
                    content={
                        platformUser ? (
                            <PlatformAccountMenu
                                user={platformUser}
                                onAction={() => setAccountMenuOpen(false)}
                            />
                        ) : (
                            <span className="assistant-web-header-user">
                                {identity?.displayName}
                            </span>
                        )
                    }
                >
                    <Button
                        className="assistant-desktop-account"
                        type="text"
                        aria-label="当前用户"
                        aria-expanded={accountMenuOpen}
                        icon={<UserOutlined />}
                    />
                </Popover>
            </nav>
            <div
                className={`assistant-desktop-frame${isChatPage ? " assistant-desktop-frame--chat" : ""}`}
            >
                <div
                    className={isChatPage ? "assistant-desktop-main" : "assistant-web-admin-scroll"}
                >
                    <div className="assistant-global-notices" aria-label="平台状态提示">
                        {outletContext.isAdmin ? (
                            <TraceAlertBanner key={outletContext.profile} transport={transport} />
                        ) : null}
                        <SecurityAlertBanner key={outletContext.profile} transport={transport} />
                    </div>
                    <Outlet context={outletContext} />
                </div>
            </div>
        </div>
    );
}
