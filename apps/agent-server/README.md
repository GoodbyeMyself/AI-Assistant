# Agent Server

平台 Node.js Composition Root，负责身份、Session/Run、ContextSnapshot、REST/SSE/AG-UI、MCP 与平台扩展装配、模型管理、附件、用量及审计。不实现产品业务 Tool 或 API 映射。

## 源码入口

```text
agent-server/
├── migrations/  # 历史 SQL 参考
│   └── 001_execution_loop.sql
├── src/  # 源码实现
│   ├── composition/  # 应用依赖装配
│   │   ├── create-application.ts
│   │   ├── dynamic-mcp-runtime.ts
│   │   ├── http-mcp-bootstrap.ts
│   │   ├── mcp-bootstrap.ts
│   │   ├── mcp-write-approval.ts
│   │   ├── platform-extension-bootstrap.ts
│   │   ├── postgres-storage.ts
│   │   └── runtime-bootstrap.ts
│   ├── http/  # HTTP 请求与资源协议
│   │   ├── ag-ui-events.ts
│   │   ├── ag-ui-run.ts
│   │   ├── api.ts
│   │   ├── node-http.ts
│   │   └── trace-operations.ts
│   ├── modules/  # 平台服务模块
│   │   ├── attachments/  # 私有附件上传、解析与访问
│   │   │   ├── config.ts
│   │   │   ├── parser-worker.ts
│   │   │   ├── parser.ts
│   │   │   ├── repository.ts
│   │   │   └── service.ts
│   │   ├── context/  # 上下文规范化与快照
│   │   │   └── context-service.ts
│   │   ├── embed/  # 嵌入票据与短期凭证
│   │   │   └── embed-ticket.ts
│   │   ├── identity/  # 可信身份接入
│   │   │   ├── http-profile-identity.ts
│   │   │   └── identity.ts
│   │   ├── mcp/  # MCP 连接与工具审批
│   │   │   ├── connection-repository.ts
│   │   │   ├── connection-service.ts
│   │   │   ├── tool-confirmation.ts
│   │   │   └── tool-form.ts
│   │   ├── model/  # 模型配置与连接管理
│   │   │   ├── model-repository.ts
│   │   │   └── model-service.ts
│   │   ├── session/  # 会话、消息与 Run 协调
│   │   │   ├── execution/  # 运行执行与发布校验
│   │   │   │   ├── answer-validator.ts  # 回答发布前校验
│   │   │   │   └── runner.ts  # 驱动官方 Agent 执行
│   │   │   ├── history/  # 历史恢复与标题规则
│   │   │   │   ├── restore.ts
│   │   │   │   └── title.ts
│   │   │   ├── persistence/  # 接口与存储实现
│   │   │   │   ├── agent-store.ts  # 统一 Store 类型
│   │   │   │   ├── postgres-schema.ts  # 运行时建表 SQL
│   │   │   │   ├── postgres-store.ts  # PostgreSQL Store
│   │   │   │   └── store.ts  # 内存 Store 与记录类型
│   │   │   └── service.ts  # 会话应用服务与调用协调
│   │   ├── traces/  # 运行追踪与审计治理
│   │   │   ├── analytics/  # 性能统计聚合
│   │   │   │   └── metrics.ts  # 性能样本聚合
│   │   │   ├── archive/  # 私有归档文件存储
│   │   │   │   └── archive-store.ts  # 私有加密归档文件读写
│   │   │   ├── collection/  # 官方回调采集
│   │   │   │   └── collector.ts  # 模型、工具及编排回调采集
│   │   │   ├── governance/  # 保留或人机协同治理规则
│   │   │   │   └── retention.ts  # 到期判定与清理规则
│   │   │   ├── operations/  # 归档、告警及密钥运维
│   │   │   │   ├── config.ts
│   │   │   │   ├── repository.ts
│   │   │   │   └── service.ts  # 归档、告警与轮换操作协调
│   │   │   ├── persistence/  # 接口与存储实现
│   │   │   │   └── repository.ts
│   │   │   ├── security/  # 追踪正文加密保护
│   │   │   │   └── payload.ts  # 追踪正文加解密与安全元数据
│   │   │   └── service.ts  # 追踪查询与正文访问治理
│   │   └── usage/  # Token 用量采集与查询
│   │       ├── usage-collector.ts
│   │       ├── usage-repository.ts
│   │       └── usage-service.ts
│   ├── shared/  # 服务端公共错误处理
│   │   └── errors.ts
│   ├── index.ts  # 公共导出入口
│   ├── main.ts
│   └── server-main.ts
├── package.json  # 包依赖与脚本
├── README.md  # 模块使用与职责说明
├── tsconfig.build.json  # 构建配置
└── tsconfig.json  # 类型检查配置
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 服务端装配与应用服务层：composition 组装依赖，http 承接请求，modules 管理身份、会话运行、MCP 治理、模型、附件和审计，shared 提供统一错误语义。

| 路径 | 职责 |
| --- | --- |
| `src/main.ts` / `src/server-main.ts` | 开发入口转入同一正式 HTTP 服务装配 |
| `src/composition/` | 应用组合、stdio/HTTP MCP、动态 MCP 快照、PostgreSQL、平台扩展与 Agent Runtime |
| `src/http/` | REST、AG-UI 命令/事件与 Node HTTP 适配 |
| `src/modules/session/` | 会话、消息、Run、事件、Evidence、发布校验与存储 |
| `src/modules/session/execution/` | Runner 与回答发布校验 |
| `src/modules/session/history/` | 历史消息恢复与会话标题规则 |
| `src/modules/session/persistence/` | Store 接口、内存/PostgreSQL 实现与建表 SQL |
| `src/modules/traces/` | 追踪主服务与各子职责的组合 |
| `src/modules/traces/collection/` / `security/` | 官方回调采集与正文加密保护 |
| `src/modules/traces/persistence/` / `governance/` | 追踪存储与保留规则 |
| `src/modules/traces/archive/` / `analytics/` / `operations/` | 私有归档、性能聚合与运维服务/配置/存储 |
| `src/modules/identity/` / `context/` / `embed/` | HTTP/Mock 身份、Context 归一化、一次性票据与短期凭证 |
| `src/modules/mcp/` | 管理配置、发现/审批、写确认与 A2UI 字段收集 |
| `src/modules/model/` / `usage/` | 加密模型配置、连接测试与 Token 用量 |
| `src/modules/attachments/` | 私有文件、元数据、Worker 文本解析与鉴权访问 |

`migrations/` 中的旧 SQL 为参考；运行时平台表初始化/版本迁移由 Store 与各 Repository 执行，官方 Checkpoint 由 PostgresSaver setup 管理。不要将旧 SQL 当作完整当前数据库结构。

目录整理仅调整文件位置和导入路径，包根公共导出保留。测试中的内部 dist 路径同步到新目录；业务代码通过包公共入口消费，不依赖内部路径。数据库 SQL、权限检查、Run 执行与审计顺序未因目录调整改变。

## 配置与持久化

- `PLATFORM_SKILLS_DIR`：可选的已审核纯平台 Skill 目录；读取 manifest.json/approval.json 后合入启动快照，不设置则不扫描。写法、批准及测试见 [本地 Skills](../../skills/README.md)。本地 Docker 配置使用只读挂载，源码服务需显式设置目录。

- `SERVER_HOST` / `SERVER_PORT` 默认 `127.0.0.1:3000`。
- 根目录 `pnpm dev:server` 使用 serve 脚本读取根 `.env`，该文件需预先存在；直接运行构建产物由部署方注入环境。
- `IDENTITY_HTTP_CONFIG_FILE` 配置实际 HTTP 身份接口；未提供时默认拒绝业务身份认证，不提供内置用户或 Mock Token。平台账号模式可独立登录。MockIdentityProvider 仅存在 tests/helpers，由测试显式注入。Context 归一化仍不是原业务授权，最终对象/行/列权限由 MCP 与业务 API 执行。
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
