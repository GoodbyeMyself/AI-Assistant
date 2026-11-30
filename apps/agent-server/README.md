# Agent Server

平台 Node.js Composition Root，负责身份、Session/Run、ContextSnapshot、REST/SSE/AG-UI、MCP 与平台扩展装配、模型管理、附件、用量及审计。不实现产品业务 Tool 或 API 映射。

## 源码入口

```text
agent-server/
├── src/
│   ├── composition/  # 应用、运行时、MCP、模型与存储装配
│   ├── http/  # 统一鉴权入口、功能路由与 HTTP/SSE 适配
│   ├── modules/
│   │   ├── attachments/  # 私有附件与解析
│   │   ├── context/  # 上下文规范化与快照
│   │   ├── embed/  # 一次性票据与短期凭证
│   │   ├── identity/  # 平台账号、可信宿主交接与业务身份
│   │   ├── mcp/  # 连接、审批、本人凭据与脱敏审计
│   │   ├── model/  # 共享及个人模型
│   │   ├── preferences/  # 本人表达偏好
│   │   ├── security/  # 预算与防护配置
│   │   ├── session/  # 会话、执行、历史、持久化及反馈评测
│   │   ├── traces/  # 采集、正文保护、存储、保留、归档与运维
│   │   └── usage/  # 用量采集与查询
│   ├── operations/  # 认证配置预检入口
│   ├── shared/  # 服务端公共错误
│   ├── index.ts  # 公共导出
│   ├── main.ts  # 开发入口
│   └── server-main.ts  # HTTP 服务启动与关闭
├── migrations/  # 历史 SQL 参考
├── package.json
└── README.md
```

目录树展示主要模块，省略模块内部文件、其他构建配置、依赖、产物和运行数据。

**功能总结：** 服务端装配与应用服务层：composition 组装依赖，http 承接请求，modules 管理身份、会话运行、MCP 治理、模型、附件和审计，shared 提供统一错误语义。

| 路径 | 职责 |
| --- | --- |
| `src/main.ts` / `src/server-main.ts` | 开发入口转入同一正式 HTTP 服务装配 |
| `src/composition/` | 应用组合、stdio/HTTP MCP、动态 MCP 快照、PostgreSQL、平台扩展与 Agent Runtime |
| `src/http/` | REST、AG-UI 命令/事件与 Node HTTP 适配 |
| `src/modules/session/` | 会话、消息、Run、事件、Evidence、发布校验、反馈评测与存储 |
| `src/modules/session/execution/` | Runner 与回答发布校验 |
| `src/modules/session/history/` | 历史消息恢复与会话标题规则 |
| `src/modules/session/persistence/` | Store 接口、内存/PostgreSQL 实现与建表 SQL |
| `src/modules/traces/` | 追踪主服务与各子职责的组合 |
| `src/modules/traces/collection/` / `security/` | 官方回调采集与正文加密保护 |
| `src/modules/traces/persistence/` / `governance/` | 追踪存储与保留规则 |
| `src/modules/traces/archive/` / `analytics/` / `operations/` | 私有归档、性能聚合与运维服务/配置/存储 |
| `src/modules/identity/` / `context/` / `embed/` | 平台账号/HTTP 业务身份、Context 归一化、一次性票据与短期凭证 |
| `src/modules/mcp/` | 管理配置、发现/审批、写确认与 A2UI 字段收集 |
| `src/modules/model/` / `usage/` | 加密模型配置、连接测试与 Token 用量 |
| `src/modules/attachments/` | 私有文件、元数据、Worker 文本解析与鉴权访问 |
| `src/modules/security/` / `preferences/` | 平台预算、防护配置与本人表达偏好 |
| `src/modules/session/evaluation-*.ts` | 用例集、实验存储与串行派发；验收边界见[变更计划](../../docs/04、详细设计/01、模块设计/04、会话与运行/01、专题与验收/01、反馈与评测/03、离线批量评测需求与设计.md#施工计划) |

`migrations/` 中的旧 SQL 为参考；运行时平台表初始化/版本迁移由 Store 与各 Repository 执行，官方 Checkpoint 由 PostgresSaver setup 管理。不要将旧 SQL 当作完整当前数据库结构。

目录整理仅调整文件位置和导入路径，包根公共导出保留。测试中的内部 dist 路径同步到新目录；业务代码通过包公共入口消费，不依赖内部路径。数据库 SQL、权限检查、Run 执行与审计顺序未因目录调整改变。

## 配置与持久化

- `PLATFORM_SKILLS_DIR`：可选的已审核纯平台 Skill 目录；读取 manifest.json/approval.json 后合入启动快照，不设置则不扫描。写法、批准及测试见 [本地 Skills](../../skills/README.md)。本地 Docker 配置使用只读挂载，源码服务需显式设置目录。

- `SERVER_HOST` / `SERVER_PORT` 默认 `127.0.0.1:3000`。
- 根目录 `pnpm dev:server` 使用 serve 脚本读取根 `.env`，该文件需预先存在；直接运行构建产物由部署方注入环境。
- `IDENTITY_HTTP_CONFIG_FILE` 配置实际 HTTP 身份接口；未提供时默认拒绝业务身份认证，不提供内置用户或 Mock Token。平台账号模式可独立登录。MockIdentityProvider 仅存在 tests/helpers，由测试显式注入。Context 归一化仍不是原业务授权，最终对象/行/列权限由 MCP 与业务 API 执行。
- `DATABASE_URL` 启用 PostgreSQL Store 与官方 PostgresSaver，并持有单实例 Runner 租约；未配置时使用内存 Store/MemorySaver 及内存管理配置，重启丢失。
- `MODEL_ENCRYPTION_KEY` 为 32 随机字节编码的 64 位十六进制，用于模型配置加密，必须长期保留。管理员在 `/models` 配置模型，旧模型环境变量只作首次导入；无模型时平台可启动，但请求前需配置启用模型。
- `ATTACHMENTS_CONFIG_FILE` 提供附件策略及私有存储路径；默认开发存储为进程工作目录下 `.data/attachments`。开发阶段部署不自动备份；保留既有数据、密钥和备份，不删除数据卷。

## MCP 与平台扩展

默认管理路径支持 Streamable HTTP。`MCP_HTTP_CONFIG_FILE` 与 `MCP_HTTP_SERVERS` 二选一，作为首次配置种子；PostgreSQL 中已有配置后以数据库为准。管理员在 `/mcp` 发现、选择并批准工具。启动不要求 MCP 在线；新 Run 加载当前批准快照，配置变化后旧审批不能继续执行。

HTTP 传输执行网络目标、DNS/SSRF、重定向、大小与超时限制。私网 HTTP 仅限部署方显式批准的本地例外。凭证在传输层提供，不进入模型参数；MCP 输出仍是不可信资料。

stdio 仅供本地开发：`MCP_DEVELOPMENT_STDIO=true`，`MCP_SERVERS` 声明各项 `serverId`、绝对 `serverEntry` 与非空 `approvals`。生产环境拒绝 stdio，且不能同时配置 HTTP。批准固定 Tool 名、Schema 摘要与风险；连接或批准校验失败时启动失败关闭，关闭服务时释放子进程。

`PLATFORM_EXTENSIONS` 只加载已安装且摘要获批的平台包，Skills 为隔离启动快照，修改批准后需重启；不支持业务插件或任意代码上传。

## 安全与验证

Session、Run、SSE、附件、Evidence 和管理接口均核验当前主体；来源详情按当前批准与用户身份重新查询并核对摘要。A2UI 提交字段后仍需独立写确认，不能以会话文字同意替代审批。

以下命令在主仓根目录执行，Codex 可按任务范围直接运行：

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
