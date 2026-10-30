# apps

`apps/` 存放可独立启动或发布的平台应用入口。这里组合 Core、MCP Client Runtime 和平台 Packages，
不承载业务契约或产品 API 映射。

## 当前应用

```text
apps/
├── agent-server/  # 服务端装配与应用服务层
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── assistant-embed/  # 嵌入壳
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── assistant-web/  # 独立 Web 壳
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── copilotkit-shell-spike/  # 兼容性实验壳
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── dev-host/  # 本地调试壳
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
└── README.md  # 模块使用与职责说明
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 应用入口层：服务端统一装配平台能力，Web/Embed 提供不同交互壳；dev-host 和 Spike 服务于开发验证。

| 目录 | 职责 |
| --- | --- |
| `agent-server/` | 唯一服务端 Composition Root；装配身份、Session、Run、ContextSnapshot、MCP Tools、Agent Runtime、REST/SSE 和 Evidence |
| `assistant-web/` | 独立 React 助手 Web，提供聊天、会话和少量管理页面 |
| `assistant-embed/` | iframe 内的 Assistant Shell，以及声明式 `assistant-loader.js` 发布入口 |
| `dev-host/` | 仅本地使用的 Token 调试壳，复用现有 Embed 与完整 Web 页面；见 [启动说明](./dev-host/README.md) |
| `copilotkit-shell-spike/` | 隔离的 AG-UI / CopilotKit 兼容性实验；可选 Shell，不替换默认 Ant Design X。详见 [copilotkit-shell-spike/README.md](./copilotkit-shell-spike/README.md) |

业务产品演示不放在主仓，统一位于独立仓库 `E:\Deep-Agents-AI-Assistant-Demo`。

## 依赖边界

- `agent-server` 可以在组合根依赖 `core/*`、`packages/*` 和经部署批准的 `extensions/*`，但不得按 Product A/B/C
  编写运行时路由分支。
- `assistant-web` 和 `assistant-embed` 复用 `assistant-ui`、`assistant-sdk`、
  `assistant-transport` 与 `iframe-bridge`，不得直接访问业务数据库或产品 API。
- `copilotkit-shell-spike` 仅依赖 `assistant-transport` 与 CopilotKit；不进入
  `assistant-ui` 核心依赖链，也不作为默认 Shell 发布物。
- 跨应用可复用代码应下沉到 `packages/*`；通用安全与执行规则应进入 `core/*`。
- 产品 API 字段映射只能进入各系统自己的外部 MCP 项目。

## 运行入口

常用根命令：

```bash
pnpm dev:server
pnpm dev:web
pnpm dev:embed
pnpm dev:host             # 手动粘贴真实 Token；自动启动样式监听
pnpm dev:copilotkit-spike   # 需 agent-server（默认 :3000）；见 copilotkit-shell-spike README
```

正式部署使用发行产物，操作方式见 [deploy/README.md](../deploy/README.md)。当前已实现 HTTP 身份接入、
PostgreSQL/官方 Checkpoint、动态 MCP 与模型管理、附件及审计。未配置身份接口/数据库的源码开发模式
分别使用 Mock 身份/内存存储；业务能力仍来自外部 MCP。实现、Mock 与真实环境验收的边界见
[实施状态](../docs/implementation-status.md)。所有 pnpm 命令由用户执行。
