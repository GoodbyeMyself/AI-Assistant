# Agent Server

平台 Node.js Composition Root，负责身份、Session/Run、ContextSnapshot、REST/SSE/AG-UI、MCP 与平台扩展装配、模型管理、附件、用量及审计。不实现产品业务 Tool 或 API 映射。

## 源码入口

| 路径 | 职责 |
| --- | --- |
| `src/main.ts` / `src/server-main.ts` | 开发入口转入同一正式 HTTP 服务装配 |
| `src/composition/` | 应用组合、stdio/HTTP MCP、动态 MCP 快照、PostgreSQL、平台扩展与 Agent Runtime |
| `src/http/` | REST、AG-UI 命令/事件与 Node HTTP 适配 |
| `src/modules/session/` | 会话、消息、Run、事件、Evidence、发布校验与存储 |
| `src/modules/identity/` / `context/` / `embed/` | HTTP/Mock 身份、Context 归一化、一次性票据与短期凭证 |
| `src/modules/mcp/` | 管理配置、发现/审批、写确认与 A2UI 字段收集 |
| `src/modules/model/` / `usage/` | 加密模型配置、连接测试与 Token 用量 |
| `src/modules/attachments/` | 私有文件、元数据、Worker 文本解析与鉴权访问 |

`migrations/` 中的旧 SQL 为参考；运行时平台表初始化/版本迁移由 Store 与各 Repository 执行，官方 Checkpoint 由 PostgresSaver setup 管理。不要将旧 SQL 当作完整当前数据库结构。

## 配置与持久化

- `SERVER_HOST` / `SERVER_PORT` 默认 `127.0.0.1:3000`。
- 根目录 `pnpm dev:server` 使用 serve 脚本读取根 `.env`，该文件需预先存在；直接运行构建产物由部署方注入环境。
- `IDENTITY_HTTP_CONFIG_FILE` 配置实际 HTTP 身份接口；未提供时使用开发用 MockIdentityProvider。Context 归一化仍不是原业务授权，最终对象/行/列权限由 MCP 与业务 API 执行。
- `DATABASE_URL` 启用 PostgreSQL Store 与官方 PostgresSaver，并持有单实例 Runner 租约；未配置时使用内存 Store/MemorySaver 及内存管理配置，重启丢失。
- `MODEL_ENCRYPTION_KEY` 为 32 随机字节编码的 64 位十六进制，用于模型配置加密，必须长期保留。管理员在 `/models` 配置模型，旧模型环境变量只作首次导入；无模型时平台可启动，但请求前需配置启用模型。
- `ATTACHMENTS_CONFIG_FILE` 提供附件策略及私有存储路径；默认开发存储为进程工作目录下 `.data/attachments`。完整备份同时包含数据库、私有文件、配置与模型主密钥。

## MCP 与平台扩展

默认管理路径支持 Streamable HTTP。`MCP_HTTP_CONFIG_FILE` 与 `MCP_HTTP_SERVERS` 二选一，作为首次配置种子；PostgreSQL 中已有配置后以数据库为准。管理员在 `/mcp` 发现、选择并批准工具。启动不要求 MCP 在线；新 Run 加载当前批准快照，配置变化后旧审批不能继续执行。

HTTP 传输执行网络目标、DNS/SSRF、重定向、大小与超时限制。私网 HTTP 仅限部署方显式批准的本地例外。凭证在传输层提供，不进入模型参数；MCP 输出仍是不可信资料。

stdio 仅供本地开发：`MCP_DEVELOPMENT_STDIO=true`，`MCP_SERVERS` 声明各项 `serverId`、绝对 `serverEntry` 与非空 `approvals`。生产环境拒绝 stdio，且不能同时配置 HTTP。批准固定 Tool 名、Schema 摘要与风险；连接或批准校验失败时启动失败关闭，关闭服务时释放子进程。

`PLATFORM_EXTENSIONS` 只加载已安装且摘要获批的平台包，Skills 为隔离启动快照，修改批准后需重启；不支持业务插件或任意代码上传。

## 安全与验证

Session、Run、SSE、附件、Evidence 和管理接口均核验当前主体；来源详情按当前批准与用户身份重新查询并核对摘要。A2UI 提交字段后仍需独立写确认，不能以会话文字同意替代审批。

以下命令由用户在主仓根目录执行：

```powershell
pnpm dev:server
pnpm --filter @assistant/agent-server build
pnpm --filter @assistant/agent-server typecheck
pnpm test:identity-http
pnpm test:mcp-http
pnpm test:a2ui
pnpm test:attachments
```

本包没有独立 test 脚本。真实数据库专项为 `pnpm test:postgres` 与 `pnpm test:attachments:postgres`，必须配置专用 `_test` 库；Mock 测试不代替真实模型、身份、业务和浏览器验收。部署细节见 [deploy](../../deploy/README.md)。
