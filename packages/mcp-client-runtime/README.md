# MCP Client Runtime

`@assistant/mcp-client-runtime` 提供业务无关的 MCP 客户端、Tool 发现与批准快照、LangChain Tool 转换及查询来源摘要。产品 Tool、输入输出 Schema、权限名称与业务 API 映射属于各系统独立 MCP。

## 目录结构

```text
mcp-client-runtime/
├── src/  # 源码实现
│   ├── transports/  # 受限 HTTP 与开发 stdio 传输
│   │   ├── http.ts
│   │   └── stdio.ts
│   ├── index.ts  # 公共导出入口
│   ├── query-evidence.ts
│   ├── tool-discovery.ts
│   ├── tool-execution-policy.ts
│   ├── tool-factory.ts
│   └── types.ts
├── package.json  # 包依赖与脚本
├── README.md  # 模块使用与职责说明
├── tsconfig.build.json  # 构建配置
└── tsconfig.json  # 类型检查配置
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** MCP 技术接入层：transports 建立受限连接，discovery 固定批准快照，factory 生成受控工具，policy 执行通用风险规则，query-evidence 关联查询来源。

## 模块与导出

| 源码 | 主要职责 / 导出 |
| --- | --- |
| `src/transports/http.ts` | Streamable HTTP、网络目标校验与受限 Fetch；connectApprovedHttpMcp、validateHttpMcpEndpoint、createRestrictedMcpFetch |
| `src/transports/stdio.ts` | 显式开发配置的本地子进程；connectDevelopmentStdioMcp |
| `src/tool-discovery.ts` | discoverMcpTools、createApprovedMcpToolSnapshot，固定 Schema 摘要及风险 |
| `src/tool-factory.ts` | createMcpLangChainTools，参数/结果校验、受控调用与敏感保护 |
| `src/tool-execution-policy.ts` | 通用 read/write/destructive 执行决策，不解释业务权限 |
| `src/query-evidence.ts` | digestMcpResult 与内部 MCP_QUERY_EVIDENCE_ARTIFACT |

HTTP 连接配置的持久化、管理员发现/审批 API、动态 Run 快照及 A2UI/写审批在 Agent Server 组合，不由本包管理。发现成功不授予工具调用权限，执行只使用批准且摘要匹配的工具。

## 安全边界

- HTTP 目标受协议、主机/IP、DNS、重定向、超时及大小约束；私网 HTTP 仅限明确批准的本地例外。
- 身份与委派凭证由可信调用上下文和传输层提供，不能从模型参数建立身份或权限。
- 输出是非可信资料，不能提升为 System Prompt；平台敏感保护不替代 MCP 与原业务 API 的行/列/对象授权。
- 来源详情由服务端校验当前主体与会话，按仍批准的 read 工具重查并核对摘要；摘要不证明模型结论正确。
- stdio 仅供受控本地开发，不能作为生产远程接入或任意脚本执行入口。

## 验证

以下命令由用户在主仓根目录执行：

```powershell
pnpm --filter @assistant/mcp-client-runtime build
pnpm --filter @assistant/mcp-client-runtime typecheck
pnpm test:mcp-1
pnpm test:mcp-http
```

本包没有独立 test 脚本。`pnpm test:mcp-1:stdio` 需设置 MCP_SERVER_ENTRY、MCP_TOOL_APPROVALS、MCP_TEST_TOOL_ARGUMENTS（可选 MCP_TEST_TOOL_NAME / MCP_SERVER_ID）；`pnpm test:mcp-1:stdio:multi` 使用 MCP_TEST_SERVERS 声明至少两个已构建 MCP 及其批准/调用参数。两者都不由根 test 自动执行。本地 Mock HTTP/工具测试不证明实际业务、凭证或模型集成通过。连接管理及部署见 [Agent Server](../../apps/agent-server/README.md) 和 [deploy](../../deploy/README.md)。
