/** 侧边栏路由常量、完整菜单树，以及按管理员/平台账号裁剪可见项。 */

import type { ReactNode } from "react";
import {
    AppstoreOutlined,
    ApiOutlined,
    BarChartOutlined,
    DashboardOutlined,
    EllipsisOutlined,
    FileDoneOutlined,
    HomeOutlined,
    MessageOutlined,
    SafetyOutlined,
    SecurityScanOutlined,
    PieChartOutlined,
} from "@ant-design/icons";

export const PAGE_PATHS = [
    "/my-connections",
    "/accounts",
    "/assistant",
    "/mcp",
    "/platform-extensions",
    "/models",
    "/run-traces",
    "/run-feedback",
    "/trace-operations",
    "/protection-audit",
    "/token-usage",
    "/security",
    "/security/overview",
    "/security/rules",
] as const;

export type PagePath = (typeof PAGE_PATHS)[number];

/** 未注册路径回落到默认智能对话页，避免壳层路由落到空白页。 */
export function normalizePathname(pathname: string): PagePath {
    if (PAGE_PATHS.includes(pathname as PagePath)) return pathname as PagePath;
    return "/assistant";
}

export interface SidebarSubmenuItem {
    path: string;
    name: string;
    icon: ReactNode;
}
export interface SidebarItem extends SidebarSubmenuItem {
    children?: SidebarSubmenuItem[];
}

export const shellRoute: { path: string; routes: SidebarItem[] } = {
    path: "/",
    routes: [
        { path: "/assistant", name: "智能对话", icon: <HomeOutlined /> },
        { path: "/run-traces", name: "会话管理", icon: <MessageOutlined /> },
        { path: "/run-feedback", name: "反馈与评测", icon: <FileDoneOutlined /> },
        { path: "/mcp", name: "MCP 管理", icon: <ApiOutlined /> },
        { path: "/token-usage", name: "Token 用量", icon: <BarChartOutlined /> },
        { path: "/security/overview", name: "额度概览", icon: <PieChartOutlined /> },
        {
            path: "/more",
            name: "更多",
            icon: <EllipsisOutlined />,
            children: [
                { path: "/security/rules", name: "安全防护", icon: <SafetyOutlined /> },
                { path: "/protection-audit", name: "脱敏审计", icon: <SecurityScanOutlined /> },
                { path: "/trace-operations", name: "审计运维", icon: <DashboardOutlined /> },
            ],
        },
        {
            path: "/models",
            name: "模型配置",
            icon: (
                <span className="anticon" aria-hidden="true">
                    <svg
                        viewBox="0 0 24 24"
                        width="1em"
                        height="1em"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={1.7}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        <rect x="5" y="5" width="14" height="14" rx="3" />
                        <rect x="9" y="9" width="6" height="6" rx="1" />
                        <path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3" />
                    </svg>
                </span>
            ),
        },
        { path: "/platform-extensions", name: "平台扩展", icon: <AppstoreOutlined /> },
    ],
};

/** 普通用户隐藏平台治理项；平台账号显示「我的业务票证」。 */
export function visibleNavigation(isAdmin: boolean, platformAccount: boolean): SidebarItem[] {
    if (isAdmin) return shellRoute.routes.filter((item) => item.path !== "/token-usage");
    return shellRoute.routes.flatMap<SidebarItem>((item) => {
        // 会话管理入口仅对管理员显示，运行记录仍按服务端归属校验。
        if (ADMIN_PAGE_PATHS.has(item.path) || item.path === "/run-traces") return [];
        if (item.children) {
            const children = item.children.filter((child) => !ADMIN_PAGE_PATHS.has(child.path));
            return children.length ? [{ ...item, children }] : [];
        }
        if (item.path === "/mcp")
            return platformAccount
                ? [{ ...item, path: "/my-connections", name: "我的业务票证" }]
                : [];
        return [item];
    });
}

export const ADMIN_PAGE_PATHS = new Set([
    "/run-feedback",
    "/accounts",
    "/platform-extensions",
    "/security",
    "/security/overview",
    "/security/rules",
    "/protection-audit",
    "/trace-operations",
]);
