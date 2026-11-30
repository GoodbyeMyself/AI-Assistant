# 智能体平台部署与更新

> 当前开发阶段规则（用户于 2026-11-03 指定）：主仓、Demo、MCP 均直接部署，不自动备份数据库、数据卷、配置、密钥、发行包或旧镜像，也不以备份作为部署前置条件。已有备份不动。本文后续保留的备份/恢复工具说明不属于当前开发部署流程；仅在用户以后明确要求时才执行。继续保留目标、密钥一致性及健康检查。账号模式部署仍须追加 `compose/docker-compose.accounts.yml`。

本目录只负责 `assistant-agents`：`postgres`、`agent-server`、`assistant-web`、`assistant-embed`。
本机于 2026-11-04 启用文档解析器后，后续更新必须继续追加 `compose/docker-compose.ocr.yml`，并保留 `compose/docker-compose.accounts.yml`。只使用默认四服务配置会遗漏解析器及后端 OCR 接入。DOCUMENT_PARSER_TOKEN 保存在本地环境文件，双方共用，禁止显示或提交；不重新生成已有令牌。脚本入口使用 `-Ocr`，账号模式仍须追加账号 overlay。
业务系统与 MCP 分别部署。平台构建、启动和健康检查不要求 MCP 在线，也不读取其他仓库。
部署使用 Docker Compose 和 Linux 容器，Windows 与 macOS 共用配置。构建与打包使用 Node 22+ 和项目声明的 pnpm。
实施方按[仓库执行约束](../AGENTS.md)运行适用的 pnpm 门禁、构建和打包。

## 目录与入口

从主仓根目录执行以下命令。完整步骤见[构建和启动平台](#2-构建和启动平台)。

| 操作 | 入口 |
| --- | --- |
| 准备部署环境 | [部署配置](#1-初始化配置) |
| 打包已构建的产物 | `pnpm pack:local` |
| 启动、停止、查看状态或日志 | [Docker Compose 命令](#6-compose-配置) |
| PowerShell 管理集成部署的容器 | `./deploy/ops/manage-compose-services.ps1 -Action status` |
| 检查本机平台服务 | `node deploy/ops/check-deployment-health.mjs` |
| 初始化本机 Silo | `./deploy/ops/initialize-silo-storage.ps1` |
| 手动备份平台 PostgreSQL | `node deploy/ops/backup-postgres.mjs` |

```text
deploy/
├── build/      # 前端构建元数据及类型声明
├── compose/    # 跨平台 Compose 基础配置与覆盖文件
├── config/     # 普通附件、OCR 附件配置和 Silo 附件策略
├── docker/     # Dockerfile、Nginx 模板和测试数据库初始化
├── ops/        # Docker 服务管理、部署初始化、健康检查和数据库备份
├── packaging/  # 发行打包入口和辅助模块
└── trace-keys/ # 私有追踪密钥挂载目录及使用说明
```

`pnpm pack:*` 命令从仓库根目录调用 `packaging/`。本机配置和数据路径以 `deploy/` 为基准，包括 `.env.local`、`.env.silo.local`、`platform-accounts/config.json`、`out/` 和 `backups/`。数据库备份由本机单独保管，Git 忽略 `backups/`。

## 1. 初始化配置

集成覆盖文件将主仓 `skills/` 只读挂载到 `/opt/assistant/skills`，并设置 PLATFORM_SKILLS_DIR。新增或修改 Skill 后须先审核并由用户执行 `pnpm skills:approve`，然后重新创建后端加载快照。详见 [Skills 编写与验收](../skills/README.md)。

在目标 Docker 环境中准备私有环境文件。全新部署至少设置 `POSTGRES_PASSWORD` 和 `MODEL_ENCRYPTION_KEY`。沿用已有部署时使用与现有数据库匹配的密码和主密钥。Windows 的 `deploy/ops/initialize-deployment-env.ps1` 可辅助生成缺失的环境变量。

| 位置 | 用途 |
| --- | --- |
| `deploy/.env.local` | 数据库密码、模型配置、本地演示的发现/写入证明密钥 |

平台启动后由管理员[在页面配置 MCP 连接](#3-页面配置-mcp)。

模型 Key、MODEL_NAME 和模型地址使用现有 `.env` 或 `deploy/.env.local`，不要提交秘密文件。
启动器先加载 `deploy/.env.local`、再加载根目录 `.env`，同名插值项以后者为准。
不要重新生成已有数据库密码；修改环境变量不会自动修改数据库卷内的密码。

## 2. 构建和启动平台

### 构建、打包与单服务更新

`pack:local` / `pack:deploy` 现在只组装已有 dist，不再隐式构建。先构建再打包；`pnpm typecheck` 已包含全量构建，执行成功后可直接打包。打包不检查源码是否比 dist 更新，不要跳过对应构建。

| 场景 | 构建 | 打包 | Compose 服务 |
| --- | --- | --- | --- |
| 全部平台服务 | `pnpm build:deploy` | `pnpm pack:local` | 使用完整配置启动 |
| 仅独立 Web | `pnpm build:web` | `pnpm pack:web` | `assistant-web` |
| 仅嵌入助手 | `pnpm build:embed` | `pnpm pack:embed` | `assistant-embed` |
| 仅后端 | `pnpm build:server` | `pnpm pack:server` | `agent-server` |
| Python 文档解析器 | 无 TypeScript 构建 | `pnpm pack:parser` | `document-parser` |

单服务更新使用 `--no-deps`，适用于依赖服务已运行的环境；首次部署使用完整启动。Shared Chat Core/UI/Transport/Contracts 修改可能同时影响多个产物，必须构建并打包所有受影响的消费者，不能只更新一个 Shell。主仓、Demo、MCP 仍独立发布。

后端打包需要运行 Linux 容器的 Docker。首次由 Node 22 Linux 容器执行 `pnpm deploy --prod --legacy`，输出 `deploy/out/server.tar.gz`。Dockerfile 直接解包，依赖的相对链接全程保留为 Linux 链接。缓存根据锁文件、生产 workspace 清单、包管理配置、补丁和 Linux Node/系统/架构判断是否复用。命中时刷新后端及工作区 `dist` 和包清单声明的 `skills` 目录（含 peer 副本），验证发行文件、链接和模块可加载。缓存异常时重新组装，打包完成后替换上一份归档。

需要强制重组依赖时执行 `pnpm pack:server -- --refresh-deps`。缓存随 `server.tar.gz` 保存。缺少归档时自动重新组装依赖。

`release.json` 增加 updatedServices 和各服务打包时间；单服务打包不冒充其他服务已更新，未选中产物保持不动。失败后不保留成功标记。打包锁 `deploy/.pack.lock` 防止并发写；如果进程被强制结束，确认没有打包进程后再手动删除该锁。打包期间不要同时构建或更新同一输出目录。

启动器自动沿用本地已配置的账号文件和 OCR 令牌所对应的 overlay；不创建备份、不修改已有密钥或数据卷。回归命令 `pnpm test:deploy-pack` 使用临时文件验证缓存失效、workspace 刷新、目录逃逸拒绝和 Web 独立打包，用例本身不调用 pnpm 或 Docker。

首次安装先执行 `pnpm install`，依赖未变时更新可省略。

```powershell
pnpm typecheck
pnpm lint
pnpm test:identity-http
pnpm test
pnpm pack:local
```

`pack:local` 生成 `deploy/out/server.tar.gz`、`web`、`embed`、`document-parser` 和平台发布信息。
新增或修改跨包导出后，先执行 typecheck（该命令先构建并刷新 dist 类型声明），再执行带类型信息的 lint；否则 ESLint 可能读取旧声明并产生大量类型无法解析的连带错误。
打包完成后，使用[统一 Compose 入口](#6-compose-配置)启动。下面的地址适用于现有宿主集成部署。

| 入口 | 地址 |
| --- | --- |
| 独立助手 | http://127.0.0.1:8080/assistant |
| Embed / Loader | http://127.0.0.1:5511 |
| Agent API 文档 | http://127.0.0.1:3411/api/v1/openapi.json |
| PostgreSQL 调试 | 127.0.0.1:55432 |

独立部署添加账号覆盖文件后，由用户通过平台账号登录。管理员随后在管理页面配置 MCP 连接。

### 按需接入业务宿主身份

需要从原业务系统自动接续用户身份与本人票证时，由部署方将下面两个私有文件放在 `deploy/host-identity/`。Windows 和 macOS 都可以追加 `-f deploy/host-identity/compose.yml`，项目目录使用 `--project-directory deploy`。使用 PowerShell 运维入口时，传入 `-HostIdentity`。

| 文件 | 内容 |
| --- | --- |
| `identity.json` | 按[身份配置定义](../apps/agent-server/src/modules/identity/business-profile-config.ts)填写可信接口、允许的来源和用户字段映射。已有实例可复制原身份 JSON。 |
| `compose.yml` | 挂载同目录的身份 JSON，并填写浏览器访问业务宿主的 Origin。 |

```yaml
services:
  agent-server:
    environment:
      IDENTITY_HTTP_CONFIG_FILE: /opt/assistant/host-identity.json
    volumes:
      - type: bind
        source: ./host-identity/identity.json
        target: /opt/assistant/host-identity.json
        read_only: true
        bind:
          create_host_path: false
  assistant-embed:
    environment:
      ASSISTANT_HOST_ORIGIN: "https://business.example.test"
      FRAME_ANCESTORS: "https://business.example.test"
```

将示例中的域名换成业务页面的实际 Origin。宿主配置目录由目标部署保管。

宿主身份接续时，原业务系统核验业务票证。平台账号登录与 MCP 管理由平台提供。

### 业务助手打开独立 Web 时接续本人业务票证

账号模式部署须加载 `compose/docker-compose.accounts.yml`。该 overlay 将 `deploy/platform-accounts/config.json` 只读挂载到后端。通过业务助手打开独立 Web 时，后端只为配置了 `hostGrantTargets` 映射的已启用 `current-user` MCP 连接保存本人票证。缺少映射时，用户仍可能进入 Web，但「我的业务票证」会显示「未保存本人票证」。

1. 核对 `deploy/host-identity/identity.json` 的宿主身份配置。按 `endpoint`、`allowedOrigin`、`tenantId`、`idPath` 的顺序组成数组，对 `JSON.stringify` 的 UTF-8 结果计算 SHA-256 十六进制摘要。
2. 在平台账号配置顶层添加 `hostGrantTargets`，每项包含管理页中的实际 MCP `serverId` 和上一步的摘要 `issuerRef`。参与摘要计算的字段变化时，同步更新映射。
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

### 配置存储

连接保存在平台 PostgreSQL 的 assistant.mcp_configuration，包含版本和创建/更新时间。
配置变更与管理员审计同事务提交，版本冲突需刷新重试，不自动覆盖他人修改。
新部署从空连接列表开始，由管理员在页面添加连接。现有部署启动时读取 PostgreSQL 中已保存的配置。
无数据库的开发模式在页面显示临时存储警告，重启后不保留修改。

### 认证与网络目标

“公开服务”不发送凭据，只允许公网 HTTPS，保留 DNS、固定目标、防重定向、超时及响应大小检查。
私有服务使用部署方批准的认证配置。已有连接的认证和写入证明按数据库中的当前配置生效。
认证配置绑定 Origin；页面不能任意读取环境变量、回显密钥、开启私网 HTTP 例外或关闭写入证明。

自有 MCP 可在管理页面选择「当前用户认证（配置发现凭证）」，填写服务地址和管理发现凭证。保存后自动测试。已有连接可编辑并切换到此方式。主机、端口、路径和发现凭证可直接在页面更新。公网使用 HTTPS，内网可使用 HTTP 或 HTTPS，环回和链路本地地址不允许。地址或凭证变更后需重新审批，业务工具仍使用本人业务票证。

部署预配置认证仍可通过 MCP_AUTH_PROFILES 设置，例如：

```json
[{"id":"reporting-auth","label":"报表服务凭证","origin":"https://mcp.example.com","authentication":"bearer","bearerTokenEnv":"REPORTING_MCP_TOKEN"}]
```

JSON 仅保存环境变量名称；实际 REPORTING_MCP_TOKEN 必须显式注入 agent-server 容器，不提交或发送。
本地 Compose 已映射 MCP_AUTH_PROFILES；新的凭证变量还需在自己的 environment 覆盖中注入。

本机 HQD 使用 `http://hqd-mcp:3102/mcp`，在 `MCP_AUTH_PROFILES` 保留现有配置并追加 Origin 为 `http://hqd-mcp:3102`、`authentication` 为 `current-user`、`localDemoHttp` 为 `true`、`discoveryTokenEnv` 为 `HQD_MCP_DISCOVERY_TOKEN` 的配置。发现凭证通过私有环境变量注入，本地 Compose 已透传。容器加载后，在平台管理页面登记 `hqd-mcp`，审阅工具及静态 Skills 后启用，实际调用使用本人 HQD 业务票证。

脱敏审计由平台按已配置的来源读取并入库。当前用户连接可使用独立的管理发现凭据识别审计来源，也可通过部署的 `MCP_AUDIT_SOURCES` 声明显式来源。 [运行追踪与审计设计](../docs/04、详细设计/01、模块设计/12、运行追踪与审计/02、功能设计.md)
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

平台数据库备份执行 `node deploy/ops/backup-postgres.mjs`；业务数据和 MCP 回执由各自工程备份。
部署更新不需要保留旧镜像，不创建旧镜像备份标签。回退需要时使用对应源码或发行包重新构建；连接配置、环境文件和数据仍按要求备份，不通过放宽批准或关闭确认回退。
应用回退不会自动回退数据库结构，配置变化后旧审批仍需重新发起。
回退到旧的文件配置版本前，必须从数据库当前批准状态准备匹配配置，不能直接使用过时迁移文件恢复已撤销的工具。
新增配置表与审计应保留，不通过删除表或记录触发旧配置重新导入。

## 5. 状态与验收

```powershell
./deploy/ops/manage-compose-services.ps1 status
./deploy/ops/manage-compose-services.ps1 logs
./deploy/ops/manage-compose-services.ps1 stop
```

stop 只停止平台四个服务，保留数据卷。verify-local 只检查平台四服务、页面/API 和未登录 401，
不检查外部业务与 MCP 在线状态。
发布后验证：MCP 停止时平台仍能启动；恢复后新请求可连接；页面配置修改后容器不重启而新 Run 使用新配置；
旧审批在配置变化后不能执行；来源详情仍按当前身份鉴权。使用只读业务请求，不重试历史失败写入。

## 6. Compose 配置

| 文件 | 用途 |
| --- | --- |
| [docker-compose.yml](compose/docker-compose.yml) | Agent Server、独立 Web 和 Embed 的基础定义 |
| [docker-compose.postgres.yml](compose/docker-compose.postgres.yml) | PostgreSQL、持久卷及后端数据库连接 |
| [docker-compose.integration.yml](compose/docker-compose.integration.yml) | 集成部署的网络、端口与 MCP 治理环境 |
| [docker-compose.accounts.yml](compose/docker-compose.accounts.yml) | 平台账号配置挂载 |
| [docker-compose.ocr.yml](compose/docker-compose.ocr.yml) | 文档解析器及内部网络 |
| [docker-compose.silo.yml](compose/docker-compose.silo.yml) | 本机 Silo 对象存储 |

从仓库根目录使用 Docker Compose v2。集成覆盖需要 Compose 支持 `!override`。以下命令适用于 Windows 和 macOS，并使用已有部署的私有环境文件。

```text
docker compose --project-directory deploy --env-file deploy/.env.local -f deploy/compose/docker-compose.postgres.yml -f deploy/compose/docker-compose.yml up -d --build --wait
```

现有部署更新时，沿用原项目名和环境文件顺序。若根目录 `.env` 用于覆盖配置，在 `deploy/.env.local` 之后传入 `--env-file .env`。针对使用宿主集成的 `assistant-agents` 实例，在 `up` 前加上 `--project-name assistant-agents -f deploy/compose/docker-compose.integration.yml`。首次使用该覆盖文件时，先准备外部 Docker 网络 `assistant-integration`。标准配置的 Web 与 Embed 默认端口分别为 `8080`、`8081`，集成配置将 Embed 端口替换为 `5511`。

按部署已启用的功能追加 `docker-compose.accounts.yml`、`docker-compose.ocr.yml` 或 `docker-compose.silo.yml`。使用 Silo 时传入对应的私有环境文件。查看状态、日志或停止服务时，复用同一组参数，把 `up -d --build --wait` 分别换成 `ps`、`logs --tail 80` 或 `stop`。已运行实例定向更新可用 `up -d --build --wait --no-deps <服务名>`。

后端发行包包含按 Docker 构建平台组装的依赖。为 Apple Silicon 打包时，在目标架构的 Docker 环境执行 `pnpm pack:server`。

打包输出在 `out/`，临时文件在 `.pack-tmp/`。分别构建和打包所选服务。打包失败时保留运行中的旧镜像。

服务异常见[故障排查](../docs/07、部署运维/02、故障排查.md)。

## 模型配置与后续更新

平台启动后，管理员访问 http://127.0.0.1:8080/models，在“新增模型”填写显示名称、供应商、模型名称、API Key 和调用参数。千问使用百炼按量服务，地域必须与 Key 匹配；首版不支持 Coding Plan 专用 Key。模型名称填写账号实际有权调用且支持工具调用的模型。

保存后可点击“测试连接”，测试会发送固定短内容检查连接与工具调用，可能产生少量费用，不执行业务工具。设置一个已启用模型为默认。独立对话和业务系统嵌入助手的会话顶部都可选择模型，选择保存在当前会话；新会话使用默认值。模型配置保存后即时用于后续请求，无需重新构建容器。运行中或等待二次确认时先完成/取消操作，再切换模型或编辑其配置。停用不会删除历史会话。

部署必须提供 MODEL_ENCRYPTION_KEY：32 个随机字节编码成 64 位十六进制。initialize-deployment-env.ps1 会在 deploy/.env.local 中首次生成并保留，禁止每次发布重新生成。该值仅用于加密，模型 API Key 在页面配置并加密存入 PostgreSQL。数据库和主密钥应分开安全备份；恢复时必须使用与数据库匹配的主密钥，否则服务拒绝解密启动。

升级会增建 assistant.model_configuration 表，不删除旧表和业务数据。首次初始化可导入已有 DEEPSEEK_API_KEY、MODEL_NAME 与官方 DEEPSEEK_BASE_URL；注册表建立后不再使用这些环境变量更新模型。确认导入成功后可移除部署环境中旧模型 Key，常规更新只需页面操作。没有模型配置时平台仍能启动，用户发送请求前需配置模型。不要提交密钥或数据库备份文件。

## Token 用量统计

更新平台发行包并启动后，访问 http://127.0.0.1:8080/token-usage。菜单入口为“Token 用量”。模型调用自动记录到平台 PostgreSQL，无需修改 MCP、业务工程或另配统计服务。按本页开头的开发部署约束执行更新。服务启动时初始化所需用量表及索引。

平台管理员可查看部署级用量元数据，普通用户只看本人。支持日期范围、日/周/月、模型、用户和调用来源组合筛选。默认近 30 天，单次最多 366 天，北京时间且周一为周起点。总览和分组展示已知输入/输出/总 Token、缓存命中、调用次数和未知调用，明细包含会话与 Run、模型配置版本及调用结果。模型连接测试也会产生真实用量，可通过来源筛选排除。

只统计本功能上线后采集的实际用量，不补造旧记录。流式中断、供应商错误或网络失败可能导致用量未知，不能据此认为没有费用；供应商账单仍是费用依据。本页不估算费用。缓存与推理 Token 不重复加入总量。服务异常重启后，未完成的记录标记为结果未知，真实已返回用量正常保留。

## 会话附件第一阶段

基础 Compose 使用 [普通附件配置](config/attachments.json)，启用 OCR 后使用 [OCR 附件配置](config/attachments.ocr.json)。Agent Server 启动时通过 `ATTACHMENTS_CONFIG_FILE` 读取配置，前端从 policy API 获取限制。Docker Compose 增加 attachment-data 私有持久卷；不要将其映射到 Nginx 静态目录。开发未设置配置路径时使用进程工作目录 .data/attachments，Windows 自定义配置需使用有效本机路径。修改后重启服务并刷新前端。

涉及附件的变更按实际影响运行构建、类型、Lint 和附件专项。PostgreSQL 用例仅使用 TEST_DATABASE_URL 所指的专用 _test 库。自行创建的嵌入 iframe 如需下载历史附件，应允许 allow-downloads，平台 Loader 已包含该设置。实现和验证范围见[附件专题](../docs/04、详细设计/01、模块设计/09、附件与文档解析/04、专题与验收/01、附件存储、解析与验收.md)，开放项见[当前工作](../docs/当前工作.md#待验收)。

上传引入新的私有数据卷，backup-postgres.mjs 当前仅做数据库备份。完整一致性备份需暂停 Agent Server 写入，同时备份 PostgreSQL、attachment-data、配置和既有模型主密钥，然后恢复服务；禁止只恢复数据库而忽略附件卷。回滚保留新增附件表及文件卷，旧版本不展示新附件，不执行删表或删卷。会话软删除后附件不可访问，但已引用文件及 checkpoint 继续保留，硬删除需另行实施。

基础解析和可选 OCR 按部署配置提供。支持类型、解析范围和文件处理限制见[附件与文档解析设计](../docs/04、详细设计/01、模块设计/09、附件与文档解析/02、功能设计.md)。

### 运行追踪正文配置

运行追踪元数据默认采集；正文需配置独立 `RUN_TRACE_ENCRYPTION_KEY`（32 字节随机值的 64 位十六进制表示），基础 Compose 已传入。本地初始化脚本只在该键不存在时生成，不输出或替换已有值。数据库与所需密钥版本必须一起备份，不能直接覆盖旧密钥；版本化轮换见下文。

普通用户仅访问归属范围内的运行元数据。追踪正文、导出、保留期清理及运维入口按平台管理员和资源边界校验。HTTP Profile 负责验证上游身份，旧的业务角色映射字段会被严格配置拒绝。Evidence 来源重查继续按当前业务权限处理。详见[安全与权限](../docs/03、架构设计/04、安全与权限.md)和[运行追踪与审计](../docs/04、详细设计/01、模块设计/12、运行追踪与审计/02、功能设计.md)。

`RUN_TRACE_PAYLOAD_RETENTION_DAYS` 控制已结束运行的追踪正文保留天数（默认 30，范围 1～3650）；基础 Compose 已传入，非法值拒绝启动。正文到期即停止读取和导出；管理员可在运行追踪页面预览并确认清理，每批最多 100 步骤，保留元数据、消息及审计。暂停和执行中的 Run 不清理，不在后台自动删除。

清理确认绑定原操作人和预览。超时、策略或记录变化时重新预览。网络中断可重试同一确认，操作范围沿用原预览。JSON 下载的 SHA-256 用于核对内容，服务器不持久保存明文导出文件。

追踪专项命令为 `pnpm test:run-traces`；可选 PostgreSQL 用例只允许专用 `*_test` 数据库，三个测试文件按顺序运行。清理不会清除 PostgreSQL 旧页面、WAL、备份或已下载副本，部署方须另行维护这些存储的保留与归档制度。

### 审计运维配置

管理入口为 `/trace-operations`，包含性能、告警、归档和密钥。由平台管理员在服务端校验通过后操作，具体行为还受租户、资源状态、留存和密钥约束。

Compose 新增 `trace-archive-data` 私有卷和只读 `deploy/trace-keys` 挂载。`RUN_TRACE_OPERATIONS` 配置归档根目录、保留和告警阈值，默认归档 365 天。归档独立于源会话软删除及在线正文过期；到期停止读取，管理员明确确认移除。备份脚本只备份数据库，完整恢复点须暂停写入，同时保存数据库、附件卷、新归档卷和所有所需密钥版本；回滚保留新表与卷。

新记录带密钥版本。使用多版本时在私有目录配置 keyring JSON，并在部署环境设置 `RUN_TRACE_KEYRING_FILE=/opt/assistant/trace-keys/keyring.json`，结构见 [私有密钥说明](trace-keys/README.md)。文件优先于单密钥环境变量；加入新密钥时保留旧版本，切换活动版本后重启，再通过页面预览/确认在线密文轮换、逐归档轮换。API 不收发密钥材料，也不自动删除密钥；退役提示不覆盖备份或 WAL，不能据此销毁恢复所需密钥。

缺少 keyId 的旧密文按现有数据约束处理，读取或轮换会被拒绝，并影响安全退役判断。告警使用平台内通知，本地归档的部署边界见审计运维设计。

选择适用的类型检查、Lint、追踪专项和身份验证。可选 PostgreSQL 分支使用专用测试库，结果单独记录。详细参数、接口和已有验证依据见[审计运维设计](../docs/04、详细设计/01、模块设计/12、运行追踪与审计/02、功能设计.md)。

## 可选：平台独立账号登录

通过 `PLATFORM_ACCOUNTS_CONFIG_FILE` 和 `compose/docker-compose.accounts.yml` 显式启用平台账号登录。平台管理员负责创建和管理平台账号。业务宿主仍通过可信业务身份接续，个人业务工具调用使用有效的本人业务授权。批准的纯说明类静态 Skills 按管理通道规则加载。初始化、账号登录与业务绑定见[身份与业务授权设计](../docs/04、详细设计/01、模块设计/01、身份与业务授权/02、功能设计.md)。

## 可选 Python OCR 服务

开启 OCR 后，解析器支持 PNG/JPG/JPEG、扫描 PDF 与混合 PDF，中文和英文识别依配置及环境校验。文件继续沿用附件鉴权和来源链路。详细边界见[附件与文档解析设计](../docs/04、详细设计/01、模块设计/09、附件与文档解析/02、功能设计.md)。

`pnpm pack:deploy` 或 `pnpm pack:local` 将批准的 Python 构建输入复制到 `out/document-parser`。Compose OCR 覆盖文件从该目录构建镜像，运行时单独使用内部网络，解析端口仅供内部服务访问。

在原私有环境文件或秘密管理系统设置 `DOCUMENT_PARSER_TOKEN`（至少 32 个可见 ASCII 字符），两端共用；不要提交实际值。原平台账号、模型和数据库密钥保持。

启用 OCR 时追加 `-f deploy/compose/docker-compose.ocr.yml`，并沿用当前项目名、环境文件与其他覆盖配置。启动、查看状态、日志和停止都使用同一组 Compose 参数。首次启动应完成适用的门禁和打包。

增加 `pnpm test:document-parser`：构建独立测试镜像，在无外网、无宿主端口、只读根文件系统的临时容器运行 Python 边界测试及真实 OCR 合成样本测试。若设置 `OCR_TEST_CHINESE_FONT` 为 Docker 可读取的本地中文字体文件，则包含中文真实识别；未设置会明确跳过中文项，不得宣称中文验收通过。字体不进入发行包。

## 独立附件对象存储
### 本机 MinIO 服务（PGSTY Silo）

运行 `./deploy/ops/initialize-silo-storage.ps1` 初始化私有桶和桶级应用凭据，再运行 `./deploy/ops/manage-compose-services.ps1 start -Service server` 让后端加载对象存储配置。Silo 使用固定版本及镜像摘要，在 Docker Desktop 中属于 `assistant-agents` 分组，容器名是 `minio`。S3 API 通过内部网络提供给 Agent Server，数据存于独立持久卷。初始化脚本可重复执行，并保留已生成的本机凭据。

下述独立主机配置适用于需要物理分离的部署。


先在独立 MinIO 主机准备私有桶，并创建专用服务凭据。Agent Server 需要桶探测权限和该桶内对象的读、写、删除权限；通过 TLS 连接跨主机服务。设置 `ATTACHMENTS_S3_ENDPOINT`、`ATTACHMENTS_S3_BUCKET`、`ATTACHMENTS_S3_ACCESS_KEY` 和 `ATTACHMENTS_S3_SECRET_KEY`，可选 `ATTACHMENTS_S3_REGION`（默认 `us-east-1`）。Compose 将这些配置传递给后端。凭据放在部署环境中。

启用后，原件、提取文本、CSV 草稿都写入桶。上传期间使用系统临时目录；PostgreSQL 保存附件归属、引用、状态及摘要。已有卷中的附件不迁移也不参与回读，切换前按开发环境约定以新会话上传附件验证。全部连接配置为空时可使用本地目录模式。
