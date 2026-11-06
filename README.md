# Deep Agents AI Assistant

企业业务智能体平台。主仓负责身份、Session/Run、ContextSnapshot、官方 Deep Agents 运行、MCP 连接治理、模型管理、Evidence、附件、审计和 Web/Embed 交互。业务 Tool、Schema、权限及原系统 API 映射由各系统独立 MCP 提供。

## 架构与仓库边界

- 一系统一 MCP；主仓不建设跨系统业务 Domain、Adapter 或统一业务能力契约。
- 使用官方 Deep Agents TypeScript SDK，不重写 Agent Loop 或 LangGraph 状态机制。
- 同一 Shared Chat Core 供独立 Web、React/JavaScript SDK 与 iframe 使用。
- MCP 发现不等于批准；新 Run 使用当前批准快照，写操作还需独立确认。
- Context、Prompt、表单与导航动作不能授予权限；MCP 和原业务系统执行最终授权及脱敏，来源查看再次鉴权。

业务 MCP 位于独立工程 `E:\Deep-Agents-AI-Assistant-MCP`，产品宿主演示位于 `E:\Deep-Agents-AI-Assistant-Demo`。各工程独立安装、构建和部署，不使用跨仓 workspace、相对路径或 `file:` 依赖。

当前基线见 [V2.2 一系统一 MCP](docs/02、架构设计/01、总体架构.md)，文档入口见 [工程文档](docs/README.md)，实际验证与未完成项见 [当前状态](docs/01、当前进度.md)。

## 目录

```text
Deep-Agents-AI-Assistant/
├── apps/  # 应用入口层
│   ├── agent-server/  # 服务端装配与应用服务层
│   ├── assistant-embed/  # 嵌入壳
│   ├── assistant-web/  # 独立 Web 壳
│   ├── copilotkit-shell-spike/  # 兼容性实验壳
│   └── dev-host/  # 本地调试壳
├── core/  # 平台基础层
│   ├── context/  # 上下文契约
│   └── evidence/  # 来源契约
├── deploy/  # 发行与运维层
├── docs/  # 架构、操作说明与验收记录
│   ├── 01、产品需求/  # 产品目标与需求
│   ├── 02、架构设计/  # 当前架构与 ADR
│   ├── 03、功能设计/  # 按功能组织设计与验收
│   ├── 01、当前进度.md
│   ├── 02、待办清单.md
│   ├── 03、智能体改进路线图.md
│   ├── 04、验证状态.md
│   ├── 05、当前变更计划.md
│   ├── 04、开发规范/  # 开发流程、规范与模板
│   └── 05、部署运维/  # 运维操作与部署记录
├── extensions/  # 具体平台扩展层
│   ├── host-navigation/  # 受控导航扩展
│   └── platform-easter-egg/  # 平台彩蛋扩展
├── packages/  # 共享技术层
│   ├── agent-runtime/  # Agent 薄封装
│   ├── assistant-sdk/  # 宿主接入层
│   ├── assistant-transport/  # 平台客户端层
│   ├── assistant-ui/  # 共享聊天核心
│   ├── contracts/  # 跨端协议层
│   ├── iframe-bridge/  # 跨来源接入层
│   ├── mcp-client-runtime/  # MCP 技术接入层
│   └── platform-extension-runtime/  # 平台扩展治理层
├── tests/  # 协议、安全与集成回归
├── skills/  # 经审核的平台方法说明与批准清单
├── scripts/  # 维护者显式执行的 Skill 批准工具
├── AGENTS.md  # 仓库实施约束
├── eslint.config.js
├── package.json  # 包依赖与脚本
├── pnpm-workspace.yaml  # 工作区与共享版本配置
├── README.md  # 模块使用与职责说明
└── tsconfig.base.json
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 平台总入口：应用装配、共享技术组件、平台基础契约与部署运维分层；业务能力由外部独立 MCP 提供。

| 目录 | 当前职责 |
| --- | --- |
| [apps](apps/README.md) | Agent Server、独立 Web、Embed、dev-host 调试壳及 CopilotKit 实验壳 |
| [packages](packages/README.md) | Agent/MCP/Extension Runtime、跨端协议、Transport、Shared Chat Core、SDK、iframe 桥 |
| [core](core/README.md) | Context 与 Evidence 的平台类型和纯规则 |
| [extensions](extensions/README.md) | 经部署批准的宿主导航、平台彩蛋扩展 |
| [deploy](deploy/README.md) | 平台打包、Docker 配置、初始化、启停、健康检查和备份 |
| [docs](docs/README.md) | 按功能整理的需求、设计、施工计划、验收及当前状态 |
| [验证状态](docs/04、验证状态.md) | 当前自动化、真实业务和部署验证范围 |
| `tests/` | 平台协议、安全、MCP、模型、附件等专项测试 |
| [skills](skills/README.md) | 根目录 Skill 编写、显式批准、启动挂载与真实模型验收 |

## 本地开发

要求 Node.js 22+ 和 `package.json` 声明的 pnpm。门禁命令由实施方执行并保留真实输出。

```powershell
cd E:\Deep-Agents-AI-Assistant
pnpm install
pnpm build
```

已有 Docker 平台时，日常 UI 调试推荐：

```powershell
$env:ASSISTANT_API_TARGET="http://127.0.0.1:3411"
pnpm dev:host
```

打开 `http://127.0.0.1:5314`，粘贴后端认可的真实 Token。dev-host 同时提供悬浮助手和完整独立 Web，并启动共享 UI 样式监听。验证成功的 Token 保存在本站点 localStorage，刷新后重新验证；仅用于本地开发。详见 [dev-host](apps/dev-host/README.md)。

也可分别运行：

| 根命令 | 默认行为 |
| --- | --- |
| `pnpm dev:server` | 从根 `.env` 启动源码服务，默认 `127.0.0.1:3000` |
| `pnpm dev:web` | Vite `5173`，默认代理 API `3411`，此目标默认使用 external 身份模式 |
| `pnpm dev:embed` | Vite `5315`，默认代理 API `3310`、宿主 Origin `5314`，需按实际服务显式对齐 |
| `pnpm dev:copilotkit-spike` | Vite `5176`，代理 API `3000`，仅 Mock 身份实验 |

源码服务启动前准备根 `.env`，配置持久的 `MODEL_ENCRYPTION_KEY`；`DATABASE_URL` 启用 PostgreSQL，`IDENTITY_HTTP_CONFIG_FILE` 启用实际 HTTP 身份接口。未配置业务身份接口时不提供默认或模拟用户，业务认证直接拒绝；平台账号模式仍可独立登录。未配置数据库时使用内存存储。模型在 `/models` 页面配置；无可用模型时可启动平台，但不能完成模型请求。

直接连接源码服务的 Web 示例：

```powershell
$env:ASSISTANT_API_TARGET="http://127.0.0.1:3000"
pnpm dev:web
```

修改共享组件 Tailwind 类时，单独运行 `pnpm --filter @assistant/assistant-ui dev:styles`；`dev:host` 已包含该监听。当前主仓没有旧的一键多仓启动脚本或根 `demo` 命令。

## 部署与当前能力

正式本地 Docker 操作见 [deploy/README.md](deploy/README.md)：先初始化配置，由用户执行质量门禁和 `pnpm pack:local`，再用 `deploy/local-compose.ps1 start` 启动平台。业务与 MCP 分别发布。

- MCP：已实现 Streamable HTTP、目标/SSRF 校验、连接管理、Schema 摘要审批和按 Run 动态快照；stdio 仅用于显式开启的本地开发，不能与 HTTP 配置混用。
- 持久化：PostgreSQL 保存会话、Run、事件、配置、审计及官方 Checkpoint，单实例 Runner 租约；未配置数据库的开发模式不持久。
- 管理：模型加密存储、连接测试、会话模型选择、MCP 管理、平台扩展状态、Token 用量及经独立授权的 MCP 脱敏审计查询。
- 聊天：受控 View、来源内联引用与重新核验、写审批、A2UI 字段收集及附件文档问答；附件首期支持 TXT/MD/CSV、文本型 PDF、DOCX，暂不支持图片理解、OCR、XLSX/PPTX。

已实现不等于当前环境已验收；真实模型、业务身份、MCP 审批及双端验证以实施状态与部署记录为准。

## 验证与规范

```powershell
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

`typecheck` 已先执行 build。真实 PostgreSQL、外部 stdio MCP、身份专项与 dev-host 测试有独立入口，不能用根 `test` 推断全部环境测试已完成；具体脚本见 `package.json`。

阅读入口：[架构索引](docs/02、架构设计/01、总体架构.md)、[实施纪律](AGENTS.md)、[平台扩展](docs/03、功能设计/13、平台扩展/02、功能设计.md)、[附件规范](docs/03、功能设计/09、附件与文档解析/02、功能设计.md)。不提交模型 Key、长期 Token、数据库备份或敏感业务样本。
