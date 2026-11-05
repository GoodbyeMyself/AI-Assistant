# Agent Runtime

`@assistant/agent-runtime` 是官方 Deep Agents TypeScript SDK 的平台薄封装，不 Fork 或重写 Agent Loop。

它只负责：

- 建立可信 `RunContext`；
- 挂载组合根传入的 LangChain Tools；
- 配置 Checkpointer、可选 FilesystemBackend/Skills/Subagents 和文件权限；
- 对诊断信息去敏；
- 设置 Tool/Model 调用预算、超时、上下文压缩及模型消息敏感检查；回答最终发布校验由 Agent Server 执行。

业务 Tools 必须先由 `@assistant/mcp-client-runtime` 完成 MCP 发现、Schema 摘要校验和部署批准，再由
`apps/agent-server` 组合根传入。本包不包含 Capability Catalog、业务 Tool Factory、产品 Adapter、
Plugin Loader 或业务 Skill Snapshot。经批准的纯平台 Extension Tools 与隔离 Skills 同样可由组合根注入。

```ts
const agent = createAgentRuntime({
  model,
  tools: approvedMcpTools,
  checkpointer,
  runtimePolicy,
});
```

主要导出为 `createAgentRuntime`、`AgentRuntimeOptions`、`runContextSchema`、运行策略 API 和
`sanitizeDiagnostic`。Deep Agents 版本与已验证 API 见
[`docs/功能设计/智能体运行治理/DeepAgents兼容性.md`](../../docs/03、功能设计/05、智能体运行治理/02、功能设计.md)。

验证命令须由用户执行：

```bash
pnpm --filter @assistant/agent-runtime build
pnpm --filter @assistant/agent-runtime typecheck
```

## 目录结构

```text
agent-runtime/
├── src/  # 源码实现
│   ├── context/  # 上下文规范化与快照
│   │   └── run-context.ts
│   ├── diagnostics/  # 诊断去敏
│   │   └── sanitize-diagnostic.ts
│   ├── runtime/  # 官方 Agent 封装与策略
│   │   ├── agent-runtime.ts
│   │   └── runtime-policy.ts
│   └── index.ts  # 公共导出入口
├── package.json  # 包依赖与脚本
├── README.md  # 模块使用与职责说明
├── tsconfig.build.json  # 构建配置
└── tsconfig.json  # 类型检查配置
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** Agent 薄封装：context 建立可信运行上下文，runtime 配置官方 Deep Agents 与平台预算策略，diagnostics 处理诊断去敏。
