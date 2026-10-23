# Business MCP Development Root

本目录用于开发多个彼此独立的业务系统 MCP。架构原则是：**一个业务系统，一个完整 MCP**。

Product A、Product B 被视为不同系统，不再通过共享 Domain、标准 Capability 或 Adapter 层归一化。
每个 MCP 自行拥有 Tool、Schema、业务语义、权限、Evidence、Prompt/Resource 和原系统 API 集成。

## 当前结构

```text
Deep-Agents-AI-Assistant-MCP/
├─ product-a-mcp/          # Product A 的完整 MCP 项目
│  ├─ src/
│  │  ├─ schemas/          # constants + shared + contracts/（Zod）
│  │  ├─ services/         # 业务查询（Mock 或调 api/）
│  │  ├─ tools/            # MCP register*（非 Zod 契约）
│  │  ├─ server.ts         # 仅组装 McpServer
│  │  └─ stdio.ts          # 本地开发入口
│  ├─ tests/
│  └─ package.json
├─ product-b-mcp/          # Product B 维护工单系统的完整 MCP 项目
│  ├─ src/
│  │  ├─ schemas.ts        # Product B 自有工单查询 Schema
│  │  ├─ server.ts         # Product B Mock 业务逻辑和 MCP 注册
│  │  └─ stdio.ts          # 本地开发入口
│  ├─ tests/
│  └─ package.json
├─ docs/architecture.md
└─ package.json
```

Product B 已作为根级 `product-b-mcp/` 独立实现。它不依赖 Product A 的 Schema，也不提供同名 Tool
或相同结果结构。本仓不创建根级 `domains/`、`servers/`、`adapters/` 或共享业务契约包。

## 与主平台的边界

`E:\Deep-Agents-AI-Assistant` 只负责身份入口、Session/Run、ContextSnapshot、Agent Runtime、MCP
连接治理、Tool 批准、预算、审计和 UI。平台通过 MCP 原生 `tools/list` 获取每个系统的 Tool Schema，
不理解或转换业务字段。

平台批准只绑定：

```text
serverId + toolName + input/output schemaDigest + riskLevel
```

每个 MCP 和原业务系统负责最终对象、行、列权限与脱敏。用户、租户、权限和 Token 不得作为模型可控
Tool 参数。Evidence 只返回 opaque reference，解析时必须按当前主体重新鉴权。

## 当前状态

- `product-a-mcp/` 按微服务 Mock 分层（`api/clients` + `services`）；提供 4 个只读 Tool，数据与授权均为 Mock，可逐 client 替换真实 API。
- `product-b-mcp/` 提供独立 `list_open_work_orders` Tool，当前数据、站点授权和 Evidence 同样为明确 Mock。
- stdio 仅用于本地开发与协议测试；生产目标仍是带 TLS 的 Streamable HTTP。
- 主平台尚未切换默认 MCP 路径，真实 IdP、业务 API 和 Evidence Resolver 尚未接入。
- 依赖结构已变化，lockfile 需要用户重新执行 `pnpm install` 更新。

## 用户验证命令

所有 `pnpm` 命令必须由用户本人执行：

```powershell
cd E:\Deep-Agents-AI-Assistant-MCP
pnpm install
pnpm test
pnpm typecheck
pnpm build
```

构建后的 Product A stdio 入口：

```text
E:\Deep-Agents-AI-Assistant-MCP\product-a-mcp\dist\stdio.js
```

Product B stdio 入口：

```text
E:\Deep-Agents-AI-Assistant-MCP\product-b-mcp\dist\stdio.js
```

## 分别挂载验证

主平台的通用 stdio 集成测试可分别指向两个服务。Product A：

```powershell
$env:MCP_SERVER_ENTRY='E:\Deep-Agents-AI-Assistant-MCP\product-a-mcp\dist\stdio.js'
$env:MCP_SERVER_ID='product-a-mcp'
$env:MCP_TOOL_APPROVALS='[{"toolName":"get_quality_trend","schemaDigest":"1e186399a946e06fc251f535634a99d0321b409c8c2eb190b97e3a397745812e","riskLevel":"read"},{"toolName":"list_table_sample_rows","schemaDigest":"03f9da7b21f7b939067086a0a4ce73fd4616a8775adab5521a1a4d01a5b8ec02","riskLevel":"read"},{"toolName":"get_table_metadata","schemaDigest":"2d2e31afa7ad70790db3d6be316135f46929f2cba0e16e1d06ebec2d41cf17ab","riskLevel":"read"},{"toolName":"search_data_assets","schemaDigest":"2036488ae65f79f663b176ba9c77c6534169df8d24b6e17b5f8f5a008b0fb761","riskLevel":"read"}]'
$env:MCP_TEST_TOOL_ARGUMENTS='{"tableId":"orders","startTime":"2026-10-07T00:00:00+08:00","endTime":"2026-10-14T00:00:00+08:00"}'
pnpm --dir E:\Deep-Agents-AI-Assistant test:mcp-1:stdio
```

Product B：

```powershell
$env:MCP_SERVER_ENTRY='E:\Deep-Agents-AI-Assistant-MCP\product-b-mcp\dist\stdio.js'
$env:MCP_SERVER_ID='product-b-mcp'
$env:MCP_TOOL_APPROVALS='[{"toolName":"list_open_work_orders","schemaDigest":"61548a2b7784e93e18fa8b5c58ba6d3535d7a1de443c8d853b7837b90778b4ee","riskLevel":"read"}]'
$env:MCP_TEST_TOOL_ARGUMENTS='{"siteCode":"east-plant","priorities":["critical","high"],"limit":10}'
pnpm --dir E:\Deep-Agents-AI-Assistant test:mcp-1:stdio
```

两次验证使用同一个平台 MCP Client Runtime，但发现的 Tool 名、Schema 和业务结果完全不同。
