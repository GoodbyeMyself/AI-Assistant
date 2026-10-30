# Assistant Web

独立 React Web Shell，使用 Ant Design、Ant Design X 与 Shared Chat Core。当前布局为窄导航轨、聊天页会话栏与主画布；管理页使用导航轨右侧内容空间。

## 目录结构

```text
assistant-web/
├── public/  # 公开静态资源
│   └── assistant-icon.svg
├── src/  # 源码实现
│   ├── app/  # 应用入口与路由
│   │   └── App.tsx
│   ├── components/  # 复用展示组件
│   │   ├── ListPagination.tsx
│   │   └── PaginatedTable.tsx
│   ├── config/  # 应用配置
│   │   ├── brand.ts
│   │   ├── identity.ts
│   │   ├── navigation.tsx
│   │   └── pagination.ts
│   ├── layout/  # 身份与页面壳布局
│   │   ├── AppLayout.tsx
│   │   ├── HeaderIdentity.tsx
│   │   └── outlet-context.ts
│   ├── pages/  # 聊天与管理功能页面
│   │   ├── assistant/
│   │   │   └── AssistantChatPage.tsx
│   │   ├── mcp/  # MCP 连接与工具审批
│   │   │   └── McpPage.tsx
│   │   ├── models/
│   │   │   └── ModelsPage.tsx
│   │   ├── platform-extensions/
│   │   │   └── PlatformExtensionsPage.tsx
│   │   ├── protection-audit/
│   │   │   ├── protection-audit.css
│   │   │   └── ProtectionAuditPage.tsx
│   │   ├── run-traces/
│   │   │   ├── run-traces.css
│   │   │   ├── RunTracesPage.tsx
│   │   │   ├── TraceAlertBanner.tsx
│   │   │   ├── TraceGovernancePanel.tsx
│   │   │   └── TraceOperationsPage.tsx
│   │   ├── runtime/  # 官方 Agent 封装与策略
│   │   │   └── ResourcePanel.tsx
│   │   ├── sessions/  # 会话操作
│   │   │   └── SessionsPage.tsx
│   │   └── token-usage/
│   │       ├── token-usage.css
│   │       └── TokenUsagePage.tsx
│   ├── styles/  # 应用样式
│   │   └── app.css
│   └── main.tsx
├── index.html
├── package.json  # 包依赖与脚本
├── README.md  # 模块使用与职责说明
├── tsconfig.build.json  # 构建配置
├── tsconfig.json  # 类型检查配置
└── vite.config.ts  # 开发代理与构建配置
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 独立 Web 壳：app 定义路由，layout 管理身份与布局，pages 承载聊天和管理功能，components 复用本应用组件，config 集中菜单、品牌、身份与分页配置。

## 页面与源码

| 路径 | 内容 |
| --- | --- |
| `/assistant` | 智能对话、会话列表、模型选择、附件、审批/表单与来源 |
| `/sessions` | 会话管理 |
| `/mcp` | 连接配置、发现、Schema/风险审批与启停 |
| `/models` | 模型配置、默认模型、连接测试 |
| `/platform-extensions` | 当前部署批准的平台扩展状态 |
| `/token-usage` | 当前租户/用户范围内的 Token 用量 |
| `/run-traces` | 运行调用链、受控正文、导出与保留治理 |
| `/trace-operations` | 归档、性能、告警与密钥轮换管理 |
| `/protection-audit` | 需要独立后端配置和管理员授权的 MCP 脱敏审计 |

`/runtime` 兼容跳转到 `/mcp`。路由见 `src/app/App.tsx`；`src/layout/` 为身份和桌面式壳层，`src/pages/` 为功能页面，`src/config/` 为品牌、菜单与身份配置，`src/styles/app.css` 为独立 Web 样式。

## 运行配置

Vite 读取仓库根 `.env`，进程环境变量优先；参考本目录 `.env.example`。

| 配置 | 默认值 / 行为 |
| --- | --- |
| `ASSISTANT_WEB_PORT` | 5173，只监听 127.0.0.1 |
| `ASSISTANT_API_TARGET` | http://127.0.0.1:3411，开发 `/api` 代理目标 |
| `VITE_IDENTITY_MODE` | 目标含 :3411 时默认 external；其他目标默认 Mock 配置 |
| `VITE_IDENTITY_LOGIN_URL` | http://127.0.0.1:19001/user/login，仅 external 模式使用 |
| `VITE_ASSISTANT_APP_NAME` | Copilot AI · 业务智能助手 |

Docker 平台 API 为 3411、发布 Web 为 8080；Vite 为 5173。external 模式按实际业务身份流程登录，后端 HTTP 身份配置的 browserOrigins 需包含访问源。修改后端身份配置需重启服务，修改 Vite 环境需重启开发进程。

源码服务默认 3000，需显式对齐：

```powershell
$env:ASSISTANT_API_TARGET="http://127.0.0.1:3000"
$env:VITE_IDENTITY_MODE="mock"
pnpm dev:web
```

真实 Token 调试可使用 [dev-host](../dev-host/README.md)，它复用完整 App 并注入凭证；正式 Web 不读取 dev-host 保存的 Token。

## 安全与验证

浏览器只消费平台 REST/SSE/AG-UI 与受控 View，不访问业务数据库或模型 Key。菜单和页面提示不替代服务端授权。来源、附件、模型、MCP 和审计操作均由后端核验当前身份。

以下命令由用户在主仓根目录执行：

```powershell
pnpm dev:web
pnpm --filter @assistant/assistant-web build
pnpm --filter @assistant/assistant-web typecheck
pnpm test:ag-ui-chat-core
```

修改共享组件 Tailwind 类时另开 `pnpm --filter @assistant/assistant-ui dev:styles`。本应用没有 e2e 脚本或本地 tests 目录；根目录专项不等同真实浏览器验收，双端交互和真实身份仍需分别验证。
