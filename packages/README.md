# packages

`packages/` 存放可复用的平台技术组件。它们为 Agent、MCP 客户端、前端和宿主接入提供 Runtime、
协议与 UI，不定义业务能力或产品 API。

当前目录分层与职责归属见 [现行工程结构](../docs/current-directory-layout.md)。

## 当前 Packages

```text
packages/
├── agent-runtime/  # Agent 薄封装
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── assistant-sdk/  # 宿主接入层
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── assistant-transport/  # 平台客户端层
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── assistant-ui/  # 共享聊天核心
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── contracts/  # 跨端协议层
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── iframe-bridge/  # 跨来源接入层
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── mcp-client-runtime/  # MCP 技术接入层
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── platform-extension-runtime/  # 平台扩展治理层
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
└── README.md  # 模块使用与职责说明
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 共享技术层：运行时负责 Agent/MCP/平台扩展执行，contracts 定义跨端协议，Transport/UI/SDK/Bridge 组成接入与交互链路。

| 目录 | 职责 |
| --- | --- |
| `agent-runtime/` | 官方 Deep Agents 的薄封装、运行策略和诊断去敏 |
| [mcp-client-runtime/](mcp-client-runtime/README.md) | 外部 MCP 连接、Tool 发现/批准快照和 LangChain Tool 安全适配；不理解业务 Schema 语义 |
| `platform-extension-runtime/` | 纯平台 Extension 的批准、Tool 包装和 Skill 隔离启动快照 |
| `contracts/` | REST、SSE、AG-UI、Assistant View、A2UI、附件及通用隐私规则 |
| `assistant-transport/` | Session/Run/Evidence、MCP/模型管理、附件/用量/审计客户端与 SSE 续传 |
| `assistant-ui/` | 双端共享 Chat Core、模型选择、附件、表单/审批、来源与公开执行过程 |
| `assistant-sdk/` | React 与原生 JavaScript 宿主接入 API |
| `iframe-bridge/` | 跨 Origin 消息、一次性 Ticket 和声明式 Loader 的安全桥 |

## 依赖边界

- Package 应当可复用，不出现 Product A/B/C 的业务分支。
- Agent Runtime 接收经批准的 MCP Tools 与 Platform Extension Tools/Skills，不硬编码产品 Tool 名或业务字段。
- UI、SDK 和 Transport 只消费受控 API/View 契约，不直接访问业务 API 或密钥。
- V2.2 中，每个系统的 MCP 独立拥有自己的 Tool、Schema、权限和业务 API。主仓不保留
  `domains/*`、`adapters/*`、业务 `skills/*`、业务模板或 Plugin SDK/Runtime。
- Platform Extension Runtime 只提供平台扩展契约和治理机制；具体 Extension 必须位于独立的
  `extensions/<extension-id>/` 目录。即使以 Plugin 命名，也不能重新引入业务 Catalog、Adapter 或产品
  契约。业务 Tool 必须继续通过批准的系统 MCP 进入 Agent Runtime。

## 新增 Package

只有代码确实需要被两个以上模块复用、并且拥有清晰公共 API 时才创建新 Package。避免建立空壳
包、按技术名词过度拆分，或用路径别名绕过 `package.json` 的 `exports` 边界。

新增或修改公共 API 时，需要同步检查：

- 依赖方向是否产生循环；
- Node/Browser 运行环境是否明确；
- 类型与运行时导出是否一致；
- 是否影响插件协议、安全边界和向后兼容；
- lint、typecheck、build 与相关回归是否覆盖。

相关文档：[现行工程结构与依赖边界](../docs/current-directory-layout.md)、
[历史工程结构](../docs/architecture-v2.0/03-工程结构与依赖规则.md)、
[Deep Agents Runtime](../docs/architecture-v2.0/06-DeepAgents运行时设计.md)。
