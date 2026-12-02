# Assistant Web

独立 React Web Shell，使用 Ant Design、Ant Design X 与 Shared Chat Core。当前布局为窄导航轨、聊天页会话栏与主画布；管理页使用导航轨右侧内容空间。

## 目录结构

```text
assistant-web/
├── public/  # 品牌静态资源
├── src/
│   ├── app/  # 平台账号门禁与路由
│   ├── components/  # 应用内表格、分页、搜索与行操作
│   ├── config/  # 品牌、菜单与分页配置
│   ├── layout/  # 身份、导航与页面布局
│   ├── pages/
│   │   ├── accounts/  # 平台账号与宿主身份交接
│   │   ├── assistant/  # 共享 ChatWorkspace 装配
│   │   ├── mcp/  # 连接、工具与 Skills 审批
│   │   ├── mcp-accounts/  # 本人 MCP 业务凭据
│   │   ├── models/  # 系统配置、模型与表达偏好
│   │   ├── platform-extensions/  # 集成页及已批准平台扩展
│   │   ├── protection-audit/  # 集中脱敏审计
│   │   ├── run-traces/  # 会话轨迹、运维、反馈与评测
│   │   ├── runtime/  # 运行资源展示组件
│   │   ├── security/  # 额度总览与防护规则
│   │   └── token-usage/  # 个人用量与统计组件
│   ├── styles/  # 应用样式
│   └── main.tsx
├── vite.config.ts
├── package.json
└── README.md
```

目录树展示主要模块，省略模块内部文件、其他构建配置、依赖、产物和运行数据。

**功能总结：** 独立 Web 壳：app 定义路由，layout 管理身份与布局，pages 承载聊天和管理功能，components 复用本应用组件，config 集中菜单、品牌、身份与分页配置。

## 页面与源码

| 路径 | 内容 |
| --- | --- |
| `/assistant` | 智能对话、会话列表、模型选择、附件、审批/表单与来源 |
| `/mcp` | 管理员管理连接、发现及 Schema/风险审批；普通平台账号展示本人连接 |
| `/integrations` | 集成。模型供应商及连接测试，管理员查看扩展，普通用户查看平台共享模型 |
| `/settings` | 系统配置，管理本人表达偏好 |
| `/accounts` | 平台账号页面，实际操作按后端权限校验 |
| `/my-connections` | 本人 MCP 连接与业务凭据 |
| `/security/overview`、`/security/rules` | 额度总览与防护规则 |
| `/token-usage` | 普通用户个人 Token 用量；管理员跳转额度总览 |
| `/run-traces` | 会话管理，含运行调用链、受控正文、导出与保留治理 |
| `/trace-operations` | 归档、性能、告警与密钥轮换管理 |
| `/protection-audit` | 按平台权限和租户边界查询集中脱敏审计 |
| `/run-feedback` | 管理员查看用户反馈、评测用例、记录、用例集及实验进度 |

`/models` 兼容跳转到 `/integrations`，旧共享模型页签进入 `/integrations?tab=shared`。旧扩展链接进入 `/integrations?tab=extensions`。旧表达偏好链接及 `/preferences` 进入 `/settings`。`/sessions` 跳转到 `/run-traces`，`/runtime` 跳转到 `/mcp`。路由见 `src/app/App.tsx`；`src/layout/` 为身份和桌面式壳层，`src/pages/` 为功能页面，`src/config/` 为品牌、菜单与身份配置，`src/styles/app.css` 为独立 Web 样式。

## 运行配置

Vite 读取仓库根 `.env`，进程环境变量优先；参考本目录 `.env.example`。

| 配置 | 默认值 / 行为 |
| --- | --- |
| `ASSISTANT_WEB_PORT` | 5173，只监听 127.0.0.1 |
| `ASSISTANT_API_TARGET` | http://127.0.0.1:3411，开发 `/api` 代理目标 |
| `VITE_IDENTITY_LOGIN_URL` | http://127.0.0.1:19001/user/login，真实身份认证失败时的登录入口 |
| `VITE_ASSISTANT_APP_NAME` | Copilot AI · 业务智能助手 |

Docker 平台 API 为 3411、发布 Web 为 8080；Vite 为 5173。所有模式均使用真实平台会话或业务身份；无本地模拟用户选择器，也不使用内置 Mock Token。旧 VITE_IDENTITY_MODE 不再切换认证模式。后端 HTTP 身份配置的 browserOrigins 需包含访问源。修改后端身份配置需重启服务，修改 Vite 环境需重启开发进程。

源码服务默认 3000，需显式对齐：

```powershell
$env:ASSISTANT_API_TARGET="http://127.0.0.1:3000"
pnpm dev:web
```

真实 Token 调试可使用 [dev-host](../dev-host/README.md)，它复用完整 App 并注入凭证；正式 Web 不读取 dev-host 保存的 Token。

## 安全与验证

浏览器只消费平台 REST/SSE/AG-UI 与受控 View，不访问业务数据库或模型 Key。菜单和页面提示不替代服务端授权。来源、附件、模型、MCP 和审计操作均由后端核验当前身份。

以下命令在主仓根目录执行，Codex 可按任务范围直接运行：

```powershell
pnpm dev:web
pnpm --filter @assistant/assistant-web build
pnpm --filter @assistant/assistant-web typecheck
pnpm test:ag-ui-chat-core
```

修改共享组件 Tailwind 类时另开 `pnpm --filter @assistant/assistant-ui dev:styles`。本应用没有 e2e 脚本或本地 tests 目录；根目录专项不等同真实浏览器验收，双端交互和真实身份仍需分别验证。
