# 智能体平台部署与更新

> 当前开发阶段规则（用户于 2026-11-03 指定）：主仓、Demo、MCP 均直接部署，不自动备份数据库、数据卷、配置、密钥、发行包或旧镜像，也不以备份作为部署前置条件。已有备份不动。本文后续保留的备份/恢复工具说明不属于当前开发部署流程；仅在用户以后明确要求时才执行。继续保留目标、密钥一致性及健康检查。账号模式部署仍须追加 `docker-compose.accounts.yml`。

本目录只负责 `assistant-agents`：`postgres`、`agent-server`、`assistant-web`、`assistant-embed`。
本机于 2026-11-04 启用文档解析器后，后续更新必须继续追加 `docker-compose.ocr.yml`，并保留 `docker-compose.accounts.yml`。只使用默认四服务配置会遗漏解析器及后端 OCR 接入。DOCUMENT_PARSER_TOKEN 保存在本地环境文件，双方共用，禁止显示或提交；不重新生成已有令牌。脚本入口使用 `-Ocr`，账号模式仍须追加账号 overlay。
业务系统与 MCP 分别部署。平台构建、启动和健康检查不要求 MCP 在线，也不读取其他仓库。
适用环境：Windows PowerShell、Docker Desktop Linux containers、Node 22+、项目声明的 pnpm。
按仓库执行约束，pnpm 命令由用户执行，每步成功后再继续。

## 目录结构

```text
deploy/
├── docker/  # 容器与代理配置
│   ├── nginx/  # Web/Embed 代理模板
│   │   ├── embed.conf.template
│   │   └── web.conf.template
│   ├── postgres/  # 测试数据库初始化
│   │   └── init-test-database.sql
│   ├── embed.Dockerfile
│   ├── normalize-deploy-links.cjs
│   ├── server.Dockerfile
│   └── web.Dockerfile
├── env/  # 部署配置样例
│   ├── process-product-a.example
│   ├── process-product-b.example
│   ├── product-a.example
│   └── product-b.example
├── trace-keys/  # 私有密钥挂载目录
│   └── README.md  # 模块使用与职责说明
├── attachments.example.json
├── backup-local.mjs
├── build-info.d.mts
├── build-info.mjs
├── docker-compose.local.yml
├── docker-compose.macos.json
├── docker-compose.postgres.yml
├── docker-compose.yml
├── initialize-local.ps1
├── local-compose.ps1
├── mcp-servers.example.json
├── pack-local.mjs
├── pack.mjs
├── README.md  # 模块使用与职责说明
└── verify-local.mjs
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 发行与运维层：pack 组装产物，docker 提供镜像和代理模板，初始化/Compose/备份/检查脚本管理本地部署，env 提供配置样例。

## 1. 初始化配置

本地 Compose 与 macOS 配置会将主仓 `skills/` 只读挂载到 `/opt/assistant/skills`，并设置 PLATFORM_SKILLS_DIR。新增或修改 Skill 后须先审核并由用户执行 `pnpm skills:approve`，然后重新创建后端加载快照；挂载目录不是热更新。新功能首次部署需先完成门禁、打包和镜像更新。详见 [Skills 编写与验收](../skills/README.md)。其他部署默认不启用，须自行配置可信目录与只读挂载。

```powershell
cd E:\Deep-Agents-AI-Assistant
./deploy/initialize-local.ps1
```

| 位置 | 用途 |
| --- | --- |
| `deploy/.env.local` | 数据库密码、模型配置、本地演示的发现/写入证明密钥 |
| `deploy/mcp/servers.json` | 首次迁移使用的 MCP 配置，不含 Token，后续以数据库为准 |
| `deploy/identity-http.local.json` | 当前部署的业务身份接口、字段映射和浏览器 Origin |

初始化只补缺失项，不覆盖现有值。首次创建 `servers.json` 时，若平台原有的
`deploy/out/local-mcp-approval.json` 存在，则原样迁移一次；否则写入 `[]`。
后续初始化和打包不覆盖该文件，不访问 MCP 仓库。现有部署应先初始化，再重新打包。

模型 Key、MODEL_NAME 和模型地址使用现有 `.env` 或 `deploy/.env.local`，不要提交秘密文件。
启动器先加载 `deploy/.env.local`、再加载根目录 `.env`，同名插值项以后者为准。
不要重新生成已有数据库密码；修改环境变量不会自动修改数据库卷内的密码。

## 2. 构建和启动平台

### 构建、打包与单服务更新（2026-11-05，待用户验证）

`pack:local` / `pack:deploy` 现在只组装已有 dist，不再隐式构建。先构建再打包；`pnpm typecheck` 已包含全量构建，执行成功后可直接打包。打包不检查源码是否比 dist 更新，不要跳过对应构建。

| 场景 | 构建 | 打包 | 更新已运行的部署 |
| --- | --- | --- | --- |
| 全部平台服务 | `pnpm build:deploy` | `pnpm pack:local` | `./deploy/local-compose.ps1 start` |
| 仅独立 Web | `pnpm build:web` | `pnpm pack:web` | `./deploy/local-compose.ps1 start -Service web` |
| 仅嵌入助手 | `pnpm build:embed` | `pnpm pack:embed` | `./deploy/local-compose.ps1 start -Service embed` |
| 仅后端 | `pnpm build:server` | `pnpm pack:server` | `./deploy/local-compose.ps1 start -Service server` |
| Python 文档解析器 | 无 TypeScript 构建 | `pnpm pack:parser` | `./deploy/local-compose.ps1 start -Service parser` |

单服务更新使用 `--no-deps`，适用于依赖服务已运行的环境；首次部署使用完整启动。Shared Chat Core/UI/Transport/Contracts 修改可能同时影响多个产物，必须构建并打包所有受影响的消费者，不能只更新一个 Shell。主仓、Demo、MCP 仍独立发布。

后端第一次打包仍需 `pnpm deploy --prod --legacy`。之后以锁文件、生产 workspace 清单、根包与包管理配置、patches、Node 版本、操作系统和架构的摘要判断依赖是否可复用。命中时保留第三方依赖，刷新后端及所有生产 workspace 包的 dist（含 peer 副本），并导入发行模块验证；依赖布局或导入异常退回完整依赖组装。包含非 dist 运行时入口的 workspace 包保守退回完整组装。

需要强制重组依赖时：`pnpm pack:server -- --refresh-deps`。不修改锁文件、不升级 pnpm，也不在本阶段移除 legacy 模式。缓存位于已忽略的 `deploy/out/server/.deploy-dependencies.json`，不包含密钥。删除 out 后会自动冷启动重组依赖。

`release.json` 增加 updatedServices 和各服务打包时间；单服务打包不冒充其他服务已更新，未选中产物保持不动。失败后不保留成功标记。打包锁 `deploy/.pack.lock` 防止并发写；如果进程被强制结束，确认没有打包进程后再手动删除该锁。打包期间不要同时构建或更新同一输出目录。

启动器自动沿用本地已配置的账号文件和 OCR 令牌所对应的 overlay；不创建备份、不修改已有密钥或数据卷。回归命令 `pnpm test:deploy-pack` 使用临时文件验证缓存失效、workspace 刷新、目录逃逸拒绝和 Web 独立打包，不调用 pnpm 或 Docker；本次尚未执行。

首次安装先执行 `pnpm install`，依赖未变时更新可省略。

```powershell
pnpm typecheck
pnpm lint
pnpm test:identity-http
pnpm test
pnpm pack:local
./deploy/local-compose.ps1 start
./deploy/local-compose.ps1 status
node deploy/verify-local.mjs
```

`pack:local` 只生成平台的 `deploy/out/server`、`web`、`embed` 和发布信息，不生成或刷新 MCP 批准。
新增或修改跨包导出后，先执行 typecheck（该命令先构建并刷新 dist 类型声明），再执行带类型信息的 lint；否则 ESLint 可能读取旧声明并产生大量类型无法解析的连带错误。
启动器只管理平台四个服务，保留 `-Group agents` 兼容旧命令，其他 Group 不再提供。
平台自行创建本地集成网络，不需要先启动业务或 MCP 容器来创建网络。

| 入口 | 地址 |
| --- | --- |
| 独立助手 | http://127.0.0.1:8080/assistant |
| Embed / Loader | http://127.0.0.1:5511 |
| Agent API 文档 | http://127.0.0.1:3411/api/v1/openapi.json |
| PostgreSQL 调试 | 127.0.0.1:55432 |

当前身份配置仍连接原业务身份接口，登录时该身份服务必须可用；它与 MCP 工具连接独立。
MCP 离线不影响平台启动，也不会使平台跳过身份验证。不要删除身份配置。
本地业务登录页为 http://127.0.0.1:19001/user/login，使用同一浏览器并保持 `127.0.0.1`。
其他业务部署需修改身份配置及前端 `VITE_IDENTITY_LOGIN_URL`。

### 业务助手打开独立 Web 时接续本人业务票证

账号模式部署须加载 `docker-compose.accounts.yml`。该 overlay 将 `deploy/platform-accounts/config.json` 只读挂载到后端。通过业务助手打开独立 Web 时，后端只为配置了 `hostGrantTargets` 映射的已启用 `current-user` MCP 连接保存本人票证。缺少映射时，用户仍可能进入 Web，但「我的业务票证」会显示「未保存本人票证」。

1. 核对实际挂载的宿主身份配置。本地为 `deploy/identity-http.local.json`。按 `endpoint`、`allowedOrigin`、`tenantId`、`idPath` 的顺序组成数组，对 `JSON.stringify` 的 UTF-8 结果计算 SHA-256 十六进制摘要。
2. 在本地平台账号配置顶层添加 `hostGrantTargets`，每项包含 `serverId` 和 `issuerRef`。Product A 的当前连接标识为 `product-a-mcp`，`issuerRef` 为上一步的摘要。宿主配置中参与摘要计算的字段变化时，须同步更新映射。
3. 重启 `agent-server`，检查健康状态。由用户从业务助手重新打开独立 Web 并完成身份交接，再到「我的业务票证」确认状态。已有 Web 会话刷新页面不会触发新的宿主交接。

业务票证用于本人业务 Tool 调用。连接配置、审批和平台审计仍由平台账号权限管理。平台账号配置属于本地私有文件，不提交仓库。

## 3. 页面配置 MCP

管理员登录后打开 http://127.0.0.1:8080/mcp ：

1. 点击“新增连接”，填写唯一连接标识、名称、完整 MCP 地址和认证配置，保存。
2. 新连接默认停用，点击“测试 / 工具审批”；只进行连接和工具发现，不执行业务操作。
3. 检查工具说明、操作风险、输入/输出 Schema 和摘要，勾选允许使用的工具。
4. 点击“批准所选并启用”并确认。新请求动态使用批准后的工具，不需要打包或重启。
5. 后续可编辑、停用、启用或移除。更换服务地址或认证会清空旧批准并停用，需重新测试和审批。

只有已批准且 Schema 摘要匹配的工具会预选，新工具不会自动批准。未被选择的工具不暴露给智能体；
已批准工具发生 Schema/风险漂移或缺失时仍拒绝调用。write/destructive 始终需要平台 AG-UI 二次确认。
移除只移除连接配置，不停止 MCP、不删除业务数据或回执；再次接入需要重新测试和批准。

### 存储与首次迁移

连接保存在平台 PostgreSQL 的 assistant.mcp_configuration，包含版本和创建/更新时间。
配置变更与管理员审计同事务提交，版本冲突需刷新重试，不自动覆盖他人修改。
平台首次没有数据库记录时，从现有 MCP_HTTP_CONFIG_FILE 或 MCP_HTTP_SERVERS 导入一次，保留原批准与认证引用。
此后数据库为唯一来源，编辑 deploy/mcp/servers.json 不会覆盖页面配置，移除后也不会重新导入。
该只读挂载文件仅保留为迁移/回退输入，不应删除数据库配置记录来强制重新导入。
无数据库的开发模式在页面显示临时存储警告，重启后不保留修改。

### 认证与网络目标

“公开服务”不发送凭据，只允许公网 HTTPS，保留 DNS、固定目标、防重定向、超时及响应大小检查。
私有服务使用部署方批准的认证配置。已有 Product A 的当前用户认证会随原连接自动迁移，原写入证明保持开启。
认证配置绑定 Origin；页面不能任意读取环境变量、回显密钥、开启私网 HTTP 例外或关闭写入证明。

自有 MCP 可在管理页面选择「当前用户认证（配置发现凭证）」，填写服务地址和管理发现凭证。保存后自动测试。已有连接可编辑并切换到此方式。主机、端口、路径和发现凭证可直接在页面更新。公网使用 HTTPS，内网可使用 HTTP 或 HTTPS，环回和链路本地地址不允许。地址或凭证变更后需重新审批，业务工具仍使用本人业务票证。

部署预配置认证仍可通过 MCP_AUTH_PROFILES 设置，例如：

```json
[{"id":"reporting-auth","label":"报表服务凭证","origin":"https://mcp.example.com","authentication":"bearer","bearerTokenEnv":"REPORTING_MCP_TOKEN"}]
```

JSON 仅保存环境变量名称；实际 REPORTING_MCP_TOKEN 必须显式注入 agent-server 容器，不提交或发送。
本地 Compose 已映射 MCP_AUTH_PROFILES；新的凭证变量还需在自己的 environment 覆盖中注入。

本机 HQD 使用 `http://hqd-mcp:3102/mcp`，在 `MCP_AUTH_PROFILES` 保留现有配置并追加 Origin 为 `http://hqd-mcp:3102`、`authentication` 为 `current-user`、`localDemoHttp` 为 `true`、`discoveryTokenEnv` 为 `HQD_MCP_DISCOVERY_TOKEN` 的配置。发现凭证通过私有环境变量注入，本地 Compose 已透传。容器加载后，在平台管理页面登记 `hqd-mcp`，审阅工具及静态 Skills 后启用，实际调用使用本人 HQD 业务票证。

脱敏审计页面需额外提供 `MCP_AUDIT_SERVER_ID`（已启用 MCP 的 Server ID）和 `MCP_AUDIT_SHARED_SECRET`（至少 64 字符，且与 `MCP_DELEGATION_SECRET` 不同）；对应 MCP 的独立部署需提供同一个审计 Server ID 和审计密钥。通过各自环境文件或密钥管理配置，不在脚本中读取另一个仓库，不提交或输出密钥。未配置时审计页面提示不可用，业务工具仍按原配置运行；页面仅能查询新 SQLite 审计记录，旧 JSON 需由 MCP 容器管理员单独查询。
认证方式支持 current-user、bearer、none 和兼容本地演示的 local-delegation。
current-user 沿用当前用户业务凭证；bearer 是服务账号，不代表逐用户授权。
发现专用凭证可使用 discoveryTokenEnv。localDemoHttp 仅用于部署方明确批准的本地例外，需要本地演示开关。
改变部署认证配置/凭证环境变量需更新容器；日常连接和工具审批在页面完成。
本轮不提供任意公网市场、OAuth 授权界面或自动授权地址发现。

### 运行与故障

平台启动不连接 MCP；普通对话无需业务工具时仍可运行。每个 MCP 独立故障隔离，在线快照缓存 30 秒，
失败冷却 5 秒后由后续请求重连，无后台循环和自动业务写入重发。
状态是最近观察结果，不是持续探活。“测试连接”结果只证明本次发现成功，不自动授予工具权限。
配置/批准变化后旧审批不能恢复，需重新发起确认；来源详情始终按当前批准和身份重新鉴权。

## 4. 更新、备份和回退

平台源码变化：执行第 2 节门禁、打包、启动，不需要同步构建或重启 MCP / 业务系统。
MCP 实现变化：只发布 MCP；Tool/Schema/风险变化时，在管理页面重新测试和审核工具，平台不必重新打包。
增删、启停或修改 MCP 地址：在管理页面操作。业务系统始终独立部署。

重启平台会清空内存业务凭证仓，刷新宿主与助手重新认证；会话和 Checkpoint 保存在 PostgreSQL。
模型环境变量修改后需重建容器，前端构建变量修改后需重新打包。身份配置变化需重启 Agent Server。
普通更新不删除平台数据卷，也不修改 MCP 回执卷。

平台数据库备份执行 `node deploy/backup-local.mjs`；业务数据和 MCP 回执由各自工程备份。
部署更新不需要保留旧镜像，不创建旧镜像备份标签。回退需要时使用对应源码或发行包重新构建；连接配置、环境文件和数据仍按要求备份，不通过放宽批准或关闭确认回退。
应用回退不会自动回退数据库结构，配置变化后旧审批仍需重新发起。
回退到旧的文件配置版本前，必须从数据库当前批准状态准备匹配配置，不能直接使用过时迁移文件恢复已撤销的工具。
新增配置表与审计应保留，不通过删除表或记录触发旧配置重新导入。

## 5. 状态与验收

```powershell
./deploy/local-compose.ps1 status
./deploy/local-compose.ps1 logs
./deploy/local-compose.ps1 stop
```

stop 只停止平台四个服务，保留数据卷。verify-local 只检查平台四服务、页面/API 和未登录 401，
不检查外部业务与 MCP 在线状态。
发布后验证：MCP 停止时平台仍能启动；恢复后新请求可连接；页面配置修改后容器不重启而新 Run 使用新配置；
旧审批在配置变化后不能执行；来源详情仍按当前身份鉴权。使用只读业务请求，不重试历史失败写入。

## 6. 本目录文件

| 文件 / 目录 | 用途与保留原因 |
| --- | --- |
| `initialize-local.ps1` | 首次初始化及补齐配置，保留已有数据库密码和模型加密主密钥 |
| `local-compose.ps1` | 平台 start / stop / status / logs；start 自动调用初始化脚本 |
| `pack-local.mjs` / `pack.mjs` | 用户执行的本地打包入口与通用发行打包实现，分别由 pack:local / pack:deploy 引用 |
| `verify-local.mjs` / `backup-local.mjs` | 平台健康检查 / 数据库备份 |
| 三个 `docker-compose*.yml` | 基础应用、PostgreSQL、本地覆盖，启动器组合使用 |
| `docker-compose.macos.json` | macOS / 旧 Compose 的完整兼容配置 |
| `docker/` | 镜像、Nginx、依赖链接修复与测试数据库初始化配置 |
| `build-info.mjs` / `build-info.d.mts` | 前端构建引用的版本信息及类型声明 |
| 身份、附件与 MCP JSON | 身份接口配置、附件策略、MCP 配置示例 |
| `env/` | 其他部署模式的环境变量示例，历史验收报告仍有引用 |
| `.env.local` / `mcp/servers.json` | 不提交的本地秘密配置 / 首次 MCP 配置迁移输入 |
| `out/` | 当前发行产物；旧 local-mcp-approval.json 仅用于一次性迁移 |
| `backups/` | 数据库恢复文件，按备份保留策略单独管理，不作为无用文件删除 |

已删除旧 `full-stack-local.ps1`：它写死其他仓库路径、同步跨仓密钥并串联业务/MCP/平台部署，
不适用于当前独立部署方式。业务与 MCP 应在各自工程发布，平台按本说明操作。
`.pack-tmp/` 是打包暂存目录，旧的已跟踪残留已清理，并加入 Git 忽略规则；不是部署输入。

各系统均在最终 out 下按选中的服务组装，Windows 避免移动 pnpm 绝对 junction；依赖未变时保留第三方虚拟存储，只刷新经过目录验证的 workspace dist。旧 Linux 整体暂存/替换方案已由单服务更新取代。
不要在打包中并行构建镜像，不移动或逐项合并 node_modules；打包失败时保留运行中的旧镜像。

依据：[MCP 官方架构](https://modelcontextprotocol.io/docs/learn/architecture)、
[LangChain MCP 接入](https://docs.langchain.com/oss/javascript/langchain/mcp)。
沿用锁定的官方 SDK 和 Deep Agents，不因文档新版本示例升级依赖或重写 Agent Loop。

## 模型配置与后续更新

平台启动后，管理员访问 http://127.0.0.1:8080/models，在“新增模型”填写显示名称、供应商、模型名称、API Key 和调用参数。千问使用百炼按量服务，地域必须与 Key 匹配；首版不支持 Coding Plan 专用 Key。模型名称填写账号实际有权调用且支持工具调用的模型。

保存后可点击“测试连接”，测试会发送固定短内容检查连接与工具调用，可能产生少量费用，不执行业务工具。设置一个已启用模型为默认。独立对话和业务系统嵌入助手的会话顶部都可选择模型，选择保存在当前会话；新会话使用默认值。模型配置保存后即时用于后续请求，无需重新构建容器。运行中或等待二次确认时先完成/取消操作，再切换模型或编辑其配置。停用不会删除历史会话。

部署必须提供 MODEL_ENCRYPTION_KEY：32 个随机字节编码成 64 位十六进制。initialize-local.ps1 会在 deploy/.env.local 中首次生成并保留，禁止每次发布重新生成。该值仅用于加密，模型 API Key 在页面配置并加密存入 PostgreSQL。数据库和主密钥应分开安全备份；恢复时必须使用与数据库匹配的主密钥，否则服务拒绝解密启动。

升级会增建 assistant.model_configuration 表，不删除旧表和业务数据。首次初始化可导入已有 DEEPSEEK_API_KEY、MODEL_NAME 与官方 DEEPSEEK_BASE_URL；注册表建立后不再使用这些环境变量更新模型。确认导入成功后可移除部署环境中旧模型 Key，常规更新只需页面操作。没有模型配置时平台仍能启动，用户发送请求前需配置模型。不要提交密钥或数据库备份文件。

## Token 用量统计

更新平台发行包并启动后，访问 http://127.0.0.1:8080/token-usage。菜单入口为“Token 用量”。模型调用自动记录到平台 PostgreSQL，无需修改 MCP、业务工程或另配统计服务。更新前先按本说明备份数据库，正常打包和启动步骤不变；启动增加 token_usage 表及索引，不重建旧表或数据卷。

管理员查看当前租户所有用户；普通用户只看本人。支持日期范围、日/周/月、模型、用户和调用来源组合筛选。默认近 30 天，单次最多 366 天，北京时间且周一为周起点。总览和分组展示已知输入/输出/总 Token、缓存命中、调用次数和未知调用，明细包含会话与 Run、模型配置版本及调用结果。模型连接测试也会产生真实用量，可通过来源筛选排除。

只统计本功能上线后采集的实际用量，不补造旧记录。流式中断、供应商错误或网络失败可能导致用量未知，不能据此认为没有费用；供应商账单仍是费用依据。本页不估算费用。缓存与推理 Token 不重复加入总量。服务异常重启后，未完成的记录标记为结果未知，真实已返回用量正常保留。

## 会话附件第一阶段

附件配置统一在 attachments.example.json，通过 ATTACHMENTS_CONFIG_FILE 由 Agent Server 启动读取，前端从 policy API 获取限制。Docker Compose 增加 attachment-data 私有持久卷；不要将其映射到 Nginx 静态目录。开发未设置配置路径时使用进程工作目录 .data/attachments，Windows 自定义配置需使用有效本机路径。修改后重启服务并刷新前端。

新增依赖后需由用户执行 pnpm install、pnpm typecheck（先构建并刷新跨包声明）、pnpm lint、pnpm build、pnpm test:attachments、pnpm test:attachments:postgres 和 pnpm test；PostgreSQL 用例仅使用 TEST_DATABASE_URL 指定的专用 _test 库。2026-10-27 部署记录已确认本地附件卷、迁移和基础健康/匿名拒绝访问检查；真实模型与登录后双端附件验收仍需单独确认，见 [附件部署记录](../docs/08、测试与验收/03、历史验证基线.md#验证依据与覆盖范围)。历史通过不替代本次变更验证。自行创建的嵌入 iframe 如需下载历史附件，需允许 allow-downloads；平台 Loader 已支持。

上传引入新的私有数据卷，backup-local.mjs 当前仅做数据库备份。完整一致性备份需暂停 Agent Server 写入，同时备份 PostgreSQL、attachment-data、配置和既有模型主密钥，然后恢复服务；禁止只恢复数据库而忽略附件卷。回滚保留新增附件表及文件卷，旧版本不展示新附件，不执行删表或删卷。会话软删除后附件不可访问，但已引用文件及 checkpoint 继续保留，硬删除需另行实施。

首期支持 TXT/MD/CSV/文本型 PDF/DOCX；扫描件、图片理解、XLSX/PPTX 暂不支持。无病毒扫描引擎，若部署方强制杀毒，须先接入扫描能力。详细边界及验收见 [会话附件上传与文档问答](../docs/04、详细设计/01、模块设计/09、附件与文档解析/02、功能设计.md)。

## macOS / 旧 Docker Compose

本机已初始化配置时，可在主仓根目录使用 `docker compose --env-file deploy/.env.local -f deploy/docker-compose.macos.json up -d --build --wait`。该完整本地配置不含新 Compose 的 `!override`，与原三个 Compose 的服务、网络及挂载保持一致；后续修改需同步维护。秘密配置仍由本部署独占，不能覆盖已有主密钥或数据库密码。详见 [2026-10-29 部署记录](../docs/07、部署运维/01、部署与更新.md)。
### 运行追踪正文配置

运行追踪元数据默认采集；正文需配置独立 `RUN_TRACE_ENCRYPTION_KEY`（32 字节随机值的 64 位十六进制表示），基础 Compose 已传入。本地初始化脚本只在该键不存在时生成，不输出或替换已有值。数据库与所需密钥版本必须一起备份，不能直接覆盖旧密钥；版本化轮换见下文。

运行追踪页面仅管理员可见元数据；正文额外需要可信 `platform:trace-content`。HTTP Profile 身份配置的 `traceContentRoles` 必须由部署方显式设置为批准的上游角色，并同时属于 `adminRoles`。默认空数组，不因管理员身份自动开放历史业务正文。此配置是独立历史审计授权，不能从 Prompt 或客户端角色传入，也不替代 Evidence 当前业务鉴权。详见 [运行追踪与审计](../docs/04、详细设计/01、模块设计/12、运行追踪与审计/02、功能设计.md)。本轮不修改本地实际凭证和角色配置，不执行部署。

`RUN_TRACE_PAYLOAD_RETENTION_DAYS` 控制已结束运行的追踪正文保留天数（默认 30，范围 1～3650）；基础 Compose 已传入，非法值拒绝启动。正文到期即停止读取和导出；管理员可在运行追踪页面预览并确认清理，每批最多 100 步骤，保留元数据、消息及审计。暂停和执行中的 Run 不清理，不在后台自动删除。

导出和清理分别需要 `platform:trace-export`、`platform:trace-retention`，身份配置通过 `traceExportRoles`、`traceRetentionRoles` 与 `adminRoles` 的交集显式授予，默认均为空。含正文导出还需 `traceContentRoles`。清理确认绑定原操作人和预览，超时、策略或记录变化时重新预览；网络中断可重试同一确认，不能扩大范围。JSON 下载的 SHA-256 仅用于核对内容，服务器不持久保存明文导出文件。

追踪专项命令为 `pnpm test:run-traces`，由用户执行；可选 PostgreSQL 用例只允许专用 `*_test` 数据库，三个测试文件按顺序运行。清理不会清除 PostgreSQL 旧页面、WAL、备份或已下载副本，部署方须另行维护这些存储的保留与归档制度。

### 审计运维第四阶段（待验证，未部署）

管理入口为 `/trace-operations`，包含性能、告警、归档和密钥。新权限由身份配置 `traceArchiveRoles`、`traceAlertRoles`、`traceKeyRoles` 显式映射，默认空且必须同时是管理员；归档创建/下载还需导出权限，含正文另需正文权限。

Compose 新增 `trace-archive-data` 私有卷和只读 `deploy/trace-keys` 挂载。`RUN_TRACE_OPERATIONS` 配置归档根目录、保留和告警阈值，默认归档 365 天。归档独立于源会话软删除及在线正文过期；到期停止读取，管理员明确确认移除。备份脚本只备份数据库，完整恢复点须暂停写入，同时保存数据库、附件卷、新归档卷和所有所需密钥版本；回滚保留新表与卷。

新记录带密钥版本。使用多版本时在私有目录配置 keyring JSON，并在部署环境设置 `RUN_TRACE_KEYRING_FILE=/opt/assistant/trace-keys/keyring.json`，结构见 [私有密钥说明](trace-keys/README.md)。文件优先于单密钥环境变量；加入新密钥时保留旧版本，切换活动版本后重启，再通过页面预览/确认在线密文轮换、逐归档轮换。API 不收发密钥材料，也不自动删除密钥；退役提示不覆盖备份或 WAL，不能据此销毁恢复所需密钥。

按本次开发要求不兼容旧数据：没有 keyId 的旧密文不猜测解密或回填，会拒绝读取/轮换并阻止安全退役。上线前须接受这个数据边界；本阶段未动实际密钥、旧数据、角色或容器。告警仅平台内通知，本地归档不提供云容灾或 WORM。

先由用户执行 `pnpm typecheck`、`pnpm lint`、`pnpm test:run-traces`、`pnpm test:identity-http` 和 `pnpm test`。专项内 PostgreSQL 分支需专用测试库；未配置时跳过，不视为数据库通过。本次不能使用旧发行包部署新功能，门禁后需重新打包。详细参数、接口与边界见 [审计运维设计](../docs/04、详细设计/01、模块设计/12、运行追踪与审计/02、功能设计.md)。

## 可选：平台独立账号登录（待用户验证，未部署）

通过可选 PLATFORM_ACCOUNTS_CONFIG_FILE 和 docker-compose.accounts.yml 显式启用。管理员创建平台账号，独立 Web 不再依赖 Product A 登录；旧业务嵌入身份保留，不自动合并历史账号。平台账号通过“我的 MCP 连接”逐个绑定业务身份后，才加载对应的已批准工具/Skills，见 [业务账号绑定](../docs/04、详细设计/01、模块设计/01、身份与业务授权/02、功能设计.md)。检查、初始化及启用步骤见 [平台独立账号](../docs/04、详细设计/01、模块设计/01、身份与业务授权/02、功能设计.md)，不要在未验证时直接切换现有部署。

## 可选 Python OCR 服务（ADR-090）

编码已完成，平台 pnpm 门禁、真实双端和模型验收待用户统一执行。开启后支持中英文 PNG/JPG/JPEG、扫描 PDF 与混合 PDF；保留原附件鉴权和来源链路。首版空白或低质量页面使整份解析失败，详细限制见 [Python OCR 说明](../docs/04、详细设计/01、模块设计/09、附件与文档解析/02、功能设计.md)。

用户执行 `pnpm pack:deploy` / `pnpm pack:local` 会将已批准的 Python 构建输入复制到 `out/document-parser`。不要直接运行 pack 脚本绕过用户 pnpm 执行要求。Compose OCR 覆盖文件构建该目录，运行时单独使用内部网络，不发布解析端口。

在原私有环境文件或秘密管理系统设置 `DOCUMENT_PARSER_TOKEN`（至少 32 个可见 ASCII 字符），两端共用；不要提交实际值。原平台账号、模型和数据库密钥保持。

Windows 启动器增加 `-Ocr`，启用后对 status/logs/stop 使用相同参数；账号模式仍需原账号覆盖配置。直接 Compose 部署时，在原文件列表最后追加 `-f deploy/docker-compose.ocr.yml`，保留当前项目名、环境文件与其他覆盖文件。macOS 的 docker-compose.macos.json 也可叠加该文件。第一次启动前先完成用户门禁和打包；本轮没有部署。

增加 `pnpm test:document-parser`：构建独立测试镜像，在无外网、无宿主端口、只读根文件系统的临时容器运行 Python 边界测试及真实 OCR 合成样本测试。若设置 `OCR_TEST_CHINESE_FONT` 为 Docker 可读取的本地中文字体文件，则包含中文真实识别；未设置会明确跳过中文项，不得宣称中文验收通过。字体不进入发行包。

## 独立附件对象存储
### 本机 MinIO 服务（PGSTY Silo）

运行 `./deploy/start-local-silo.ps1` 初始化私有桶和桶级应用凭据，再运行 `./deploy/local-compose.ps1 start -Service server` 让后端加载对象存储配置。Silo 使用固定版本及镜像摘要，在 Docker Desktop 中属于 `assistant-agents` 分组，容器名是 `minio`。S3 API 通过内部网络提供给 Agent Server，数据存于独立持久卷。初始化脚本可重复执行，并保留已生成的本机凭据。

下述独立主机配置适用于需要物理分离的部署。


先在独立 MinIO 主机准备私有桶，并创建专用服务凭据。Agent Server 需要桶探测权限和该桶内对象的读、写、删除权限；通过 TLS 连接跨主机服务。设置 `ATTACHMENTS_S3_ENDPOINT`、`ATTACHMENTS_S3_BUCKET`、`ATTACHMENTS_S3_ACCESS_KEY` 和 `ATTACHMENTS_S3_SECRET_KEY`，可选 `ATTACHMENTS_S3_REGION`（默认 `us-east-1`）。Compose 将这些配置传递给后端。凭据放在部署环境中。

启用后，原件、提取文本、CSV 草稿都写入桶。上传期间使用系统临时目录；PostgreSQL 保存附件归属、引用、状态及摘要。已有卷中的附件不迁移也不参与回读，切换前按开发环境约定以新会话上传附件验证。全部连接配置为空时可使用本地目录模式。
