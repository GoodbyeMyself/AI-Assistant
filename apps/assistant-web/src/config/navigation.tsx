/** 侧边栏路由常量、完整菜单树，以及按管理员/平台账号裁剪可见项。 */

import type { ReactNode } from "react";
import {
    AppstoreOutlined,
    AuditOutlined,
    ApiOutlined,
    BarChartOutlined,
    HomeOutlined,
    MessageOutlined,
    NodeIndexOutlined,
    SecurityScanOutlined,
    SettingOutlined,
    PieChartOutlined,
} from "@ant-design/icons";

export const PAGE_PATHS = [
    "/my-connections",
    "/accounts",
    "/assistant",
    "/sessions",
    "/mcp",
    "/platform-extensions",
    "/models",
    "/run-traces",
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
        { path: "/sessions", name: "会话管理", icon: <MessageOutlined /> },
        { path: "/models", name: "模型配置", icon: <SettingOutlined /> },
        { path: "/platform-extensions", name: "平台扩展", icon: <AppstoreOutlined /> },
        { path: "/mcp", name: "MCP 管理", icon: <ApiOutlined /> },
        { path: "/token-usage", name: "Token 用量", icon: <BarChartOutlined /> },
        { path: "/security/overview", name: "额度概览", icon: <PieChartOutlined /> },
        { path: "/security/rules", name: "安全防护", icon: <SecurityScanOutlined /> },
        {
            path: "/audit",
            name: "审计中心",
            icon: <AuditOutlined />,
            children: [
                { path: "/run-traces", name: "运行追踪", icon: <NodeIndexOutlined /> },
                { path: "/protection-audit", name: "脱敏审计", icon: <SecurityScanOutlined /> },
                { path: "/trace-operations", name: "审计运维", icon: <SettingOutlined /> },
            ],
        },
    ],
};

/** 普通用户隐藏平台治理项；非平台账号将 MCP 管理改为「我的连接」。 */
export function visibleNavigation(isAdmin: boolean, platformAccount: boolean): SidebarItem[] {
    if (isAdmin) return shellRoute.routes.filter((item) => item.path !== "/token-usage");
    return shellRoute.routes.flatMap<SidebarItem>((item) => {
        if (["/platform-extensions", "/security/overview", "/security/rules"].includes(item.path))
            return [];
        if (item.path === "/audit")
            return [{ path: "/run-traces", name: "运行追踪", icon: <NodeIndexOutlined /> }];
        if (item.path === "/mcp")
            return platformAccount
                ? [{ ...item, path: "/my-connections", name: "我的 MCP 连接" }]
                : [];
        return [item];
    });
}

export const ADMIN_PAGE_PATHS = new Set([
    "/accounts",
    "/platform-extensions",
    "/security",
    "/security/overview",
    "/security/rules",
    "/protection-audit",
    "/trace-operations",
]);
