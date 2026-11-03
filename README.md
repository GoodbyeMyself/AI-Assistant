# Business MCP Development Root

开发部署约定（2026-11-03）：按用户要求，主仓、Demo、MCP 均直接部署，不自动创建数据、配置或镜像备份；现有备份不动。完整约束见 [AGENTS.md](./AGENTS.md) 和 [部署说明](./deploy/README.md)。

本目录用于开发多个彼此独立的业务系统 MCP。架构原则是：**一个业务系统，一个完整 MCP**。

当前仅维护 Product A MCP；未来其他系统按需新增独立项目，不通过共享 Domain、标准 Capability 或 Adapter 层归一化。
每个 MCP 自行拥有 Tool、Schema、业务语义、权限、Evidence、Prompt/Resource 和原系统 API 集成。

## 当前结构

```text
Deep-Agents-AI-Assistant-MCP/
├─ product-a-mcp/          # Product A 的完整 MCP 项目
│  ├─ src/
│  │  ├─ configured-tools/ # YAML 工具配置、注册与执行
│  │  ├─ api/              # 原业务网关访问
│  │  ├─ http/             # HTTP、身份与管理路由
│  │  ├─ mcp/              # 协议上下文与治理常量
│  │  ├─ security/         # 脱敏与写治理
│  │  ├─ audit/            # 审计存储与查询
│  │  ├─ tools/               # 按微服务分组的工具 YAML
│  ├─ skills/           # 业务 Skill 加载与发布
│  │  ├─ server.ts         # 仅组装 McpServer
│  │  └─ stdio.ts          # 本地开发入口
│  ├─ tools/               # 按微服务分组的工具 YAML
│  ├─ skills/              # Product A 业务 Skill 文档
│  ├─ tests/
│  └─ package.json
├─ docs/architecture.md
└─ package.json
```

本仓不创建根级 `domains/`、`servers/`、`adapters/` 或共享业务契约包。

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

- `product-a-mcp/` 仅封装真实 Product A 网关，提供七个 YAML 只读 Tool；旧四个 Mock 工具和实现已移除，详见 product-a-mcp/README.md。
- stdio 仅用于本地开发与协议测试；生产目标仍是带 TLS 的 Streamable HTTP。
- 当前本地部署使用真实业务身份与网关，平台通过批准快照调用；尚无 Evidence Resolver，不伪造引用。
- 依赖结构已变化，lockfile 需要用户重新执行 `pnpm install` 更新。

## Node.js 运行环境

使用 Node.js 22 的最新补丁版，最低为 22.13.0。审计模块依赖 node:sqlite；Node 18 无法运行本项目测试。使用 nvm 时，在仓库根执行 `nvm install`、`nvm use`，再用 `node -v` 确认当前终端版本。类型检查或构建成功不代表运行时兼容。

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

Product A 的当前工具、批准配置和部署验证步骤见 [部署说明](deploy/README.md)；工具清单以当前配置及发现结果为准。

业务 Skills 首期接入与验证见 [Product A Skills](product-a-mcp/docs/skills.md)。
