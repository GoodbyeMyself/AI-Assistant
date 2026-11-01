import {
  AppstoreOutlined,
  ApiOutlined,
  HomeOutlined,
  MessageOutlined,
  SecurityScanOutlined,
  SettingOutlined,
} from "@ant-design/icons";

export const PAGE_PATHS = [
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
] as const;

export type PagePath = (typeof PAGE_PATHS)[number];

export function normalizePathname(pathname: string): PagePath {
  if (PAGE_PATHS.includes(pathname as PagePath)) return pathname as PagePath;
  return "/assistant";
}

export const shellRoute = {
  path: "/",
  routes: [
    { path: "/assistant", name: "智能对话", icon: <HomeOutlined /> },
    { path: "/sessions", name: "会话管理", icon: <MessageOutlined /> },
    { path: "/mcp", name: "MCP 管理", icon: <ApiOutlined /> },
    { path: "/platform-extensions", name: "平台扩展", icon: <AppstoreOutlined /> },
    { path: "/security", name: "安全与额度", icon: <SecurityScanOutlined /> },
    { path: "/models", name: "模型配置", icon: <SettingOutlined /> },
    { path: "/trace-operations", name: "审计运维", icon: <SecurityScanOutlined /> },
    { path: "/run-traces", name: "运行追踪", icon: <ApiOutlined /> },
    { path: "/protection-audit", name: "脱敏审计", icon: <SecurityScanOutlined /> },
    { path: "/token-usage", name: "Token 用量", icon: <AppstoreOutlined /> },
  ],
};
