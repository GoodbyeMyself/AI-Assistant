# apps

`apps/` 存放可独立启动或发布的平台应用入口。这里组合 Core、MCP Client Runtime 和平台 Packages，
不承载业务契约或产品 API 映射。

## 当前应用

```text
apps/
├── assistant-desktop/  # 在线加载 Web 的桌面壳，含本机连接设置
├── agent-server/  # 服务端装配与应用服务层
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── assistant-embed/  # 嵌入壳
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── assistant-web/  # 独立 Web 壳
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── copilotkit-shell-spike/  # 已退役实验归档
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── dev-host/  # 本地调试壳
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
└── README.md  # 模块使用与职责说明
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 应用入口层：服务端统一装配平台能力，Web/Embed 提供不同交互壳；dev-host 服务于开发验证。

| 目录 | 职责 |
| --- | --- |
| `agent-server/` | 唯一服务端 Composition Root；装配身份、Session、Run、ContextSnapshot、MCP Tools、Agent Runtime、REST/SSE 和 Evidence |
| `assistant-desktop/` | Windows/macOS 在线桌面入口，本机配置、窗口与受控文件交互；见[说明](assistant-desktop/README.md) |
| `assistant-web/` | 独立 React 助手 Web，提供共享聊天入口及账号、MCP、模型、安全、用量、追踪和评测管理页面 |
| `assistant-embed/` | iframe 内的 Assistant Shell，以及声明式 `assistant-loader.js` 发布入口 |
| `dev-host/` | 仅本地使用的 Token 调试壳，复用现有 Embed 与完整 Web 页面；见 [启动说明](dev-host/README.md) |
| `copilotkit-shell-spike/` | 已退役的 AG-UI / CopilotKit 实验归档，保留源码与历史验证。见[归档说明](copilotkit-shell-spike/README.md) |

真实治理业务宿主由 [Data-Governance](https://github.com/GoodbyeMyself/Data-Governance) 维护。通用助手联调使用本仓的 [dev-host](dev-host/README.md)。

## 依赖边界

- `agent-server` 可以在组合根依赖 `core/*`、`packages/*` 和经部署批准的 `tools/*`，但不得按 Product A/B/C
  编写运行时路由分支。
- `assistant-web` 通过 `assistant-transport` 和 `assistant-ui` 装配共享聊天；`assistant-embed` 通过
  `assistant-sdk`、`assistant-transport` 与 `iframe-bridge` 接入同一聊天核心。两端不得直接访问业务数据库或产品 API。
- `dev-host` 通过开发期 Vite alias 复用 Web、Embed 和共享包源码，不进入正式发行链。
- 退役实验已移出活动 workspace 和常规门禁。
- 跨应用可复用代码应下沉到 `packages/*`；通用安全与执行规则应进入 `core/*`。
- 产品 API 字段映射只能进入各系统自己的外部 MCP 项目。

## 运行入口

常用根命令：

```bash
pnpm dev:server
pnpm dev:desktop          # 在线加载现有平台，首次启动配置地址
pnpm dev:web
pnpm dev:embed
pnpm dev:host             # 手动粘贴真实 Token；自动启动样式监听
```

正式部署使用发行产物，操作方式见 [deploy/README.md](../deploy/README.md)。当前已实现 HTTP 身份接入、
PostgreSQL/官方 Checkpoint、动态 MCP 与模型管理、附件及审计。未配置 HTTP 身份接口时默认拒绝业务身份认证，
平台账号可按独立配置登录，不提供 Mock 身份或 Token 回退。未配置数据库时使用内存存储，重启丢失。
业务能力来自外部 MCP，平台管理权限与本人业务调用授权分离。

实现状态、验证入口与开放事项见[当前工作](../docs/当前工作.md)。
Codex 可执行本仓 pnpm 和本地部署命令；远端部署、push、删库/删卷、轮换密钥及真实业务写操作须逐次批准。
