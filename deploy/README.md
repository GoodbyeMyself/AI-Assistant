# 智能体平台 Docker 部署

Windows 和 macOS 共用一套 Docker Compose 配置，运行 Linux 容器。构建使用 Node.js 22+ 和仓库指定的 pnpm。业务系统与 MCP 独立发布。

首次部署按顺序完成[初始化](#1-初始化配置)、[构建与打包](#2-构建和启动平台)、[Compose 启动](#6-compose-配置)和[健康检查](#5-状态与验收)。

## 目录与入口

| 路径 | 职责 |
| --- | --- |
| `build/`、`packaging/` | 前端构建信息与发行包组装 |
| `compose/`、`docker/` | Compose 配置、Dockerfile 和 Nginx 模板 |
| `config/` | 附件、OCR 和 Silo 权限策略 |
| `ops/` | 环境初始化、容器操作、健康检查和数据库备份 |
| `platform-accounts/`、`host-identity/` | 平台账号与可选业务宿主登录配置 |
| `trace-keys/` | 可选运行追踪密钥的挂载目录 |
| `out/` | Docker 构建镜像所需的发行产物 |

## 1. 初始化配置

- 在本地忽略的 `deploy/.env.local` 设置 `POSTGRES_PASSWORD` 和 `MODEL_ENCRYPTION_KEY`。Silo 凭据使用本地忽略的 `deploy/.env.silo.local`。主密钥使用 32 个随机字节的 64 位十六进制表示。更新已有部署时继续使用与现有数据库配套的密码和主密钥。Windows 可用 `./deploy/ops/initialize-deployment-env.ps1` 补齐缺失项。
- 若使用根目录 `.env` 覆盖配置，将它放在 `deploy/.env.local` 之后传给 Compose。同名变量以后加载的环境文件为准。
- 使用平台账号登录时，准备私有的 `deploy/platform-accounts/config.json`，并加载账号覆盖文件。账号表为空时用 `bootstrapAdmin` 初始化首个管理员。 [平台账号字段说明](platform-accounts/README.md)

### 按需接入业务宿主身份

在私有的 `deploy/host-identity/` 中准备 `identity.json` 和 `compose.yml`。前者指定用户资料接口和字段映射，后者设置浏览器 Origin 并只读挂载身份文件。启用时追加 `-f deploy/host-identity/compose.yml`。已有集成实例使用 PowerShell 时，传入 `-HostIdentity`。 [宿主文件与字段说明](host-identity/README.md)

需要为新部署准备覆盖文件时，可按下面的结构填写真实宿主 Origin。挂载源以 `deploy/` 为基准。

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

### 业务助手打开独立 Web 时接续本人业务票证

平台账号配置中的 `hostGrantTargets` 使用 `issuerRef` 关联已启用的「当前用户」MCP 连接。配置生效后，从业务助手重新打开独立 Web，在「我的业务票证」核对接续结果。摘要计算方法见[平台账号说明](platform-accounts/README.md#宿主票证接续)。

## 2. 构建和启动平台

### 构建、打包与单服务更新

在仓库根目录执行 `pnpm install` 安装依赖。按变更范围运行 Lint、类型检查和相关测试。`pnpm typecheck` 已包含全量构建。打包使用已生成的产物。

| 更新范围 | 构建 | 打包 | Compose 服务 |
| --- | --- | --- | --- |
| 全部平台服务 | `pnpm build:deploy` | `pnpm pack:local` | 完整启动 |
| 后端 | `pnpm build:server` | `pnpm pack:server` | `agent-server` |
| 独立 Web | `pnpm build:web` | `pnpm pack:web` | `assistant-web` |
| 嵌入助手 | `pnpm build:embed` | `pnpm pack:embed` | `assistant-embed` |
| 文档解析器 | Python 依赖由 Docker 镜像构建 | `pnpm pack:parser` | `document-parser` |
| 工具与扩展 Runner | Compose 根据 `docker/integration-runner.Dockerfile` 构建 | 随部署目录交付 Runner 入口、Dockerfile 和 Compose 覆盖文件 | `integration-runner` |

后端归档 `deploy/out/server.tar.gz` 在 Linux Docker 容器内组装。Apple Silicon 在目标架构的 Docker 环境执行后端打包。可用 `pnpm pack:server -- --refresh-deps` 强制刷新依赖，通过 `deploy/out/release.json` 核对本次更新的服务。 [打包与发布细节](../docs/07、部署运维/01、部署与更新.md)

打包完成后按[Compose 配置](#6-compose-配置)启动。默认 Web 地址为 `http://127.0.0.1:8080/assistant`。标准部署的 Embed 端口是 `8081`，集成部署使用 `5511`，并通过 `3411` 暴露后端 API。

管理员可在 `/models` 添加并测试模型，再设置默认模型。 [模型配置与用量](../docs/04、详细设计/01、模块设计/07、模型与用量/02、功能设计.md)

## 3. 页面配置 MCP

平台管理员在 `/mcp` 新增连接，填写目标地址和认证配置，然后测试连接、审批工具或 Skills 并启用。地址或认证变更后需重新审批。

「当前用户」连接使用管理发现凭据读取工具和 Skills，业务调用使用用户本人的业务票证。部署预配置通过 `MCP_AUTH_PROFILES` 提供认证引用，对应凭据由部署环境注入。连接及审批存入 PostgreSQL。 [MCP 配置与治理](../docs/04、详细设计/01、模块设计/02、MCP连接与工具治理/02、功能设计.md)

## 4. 更新、备份和回退

更新前核对目标、活动 Run 和现有 Compose 覆盖。单服务更新前确认依赖已运行，然后使用 `up -d --build --wait --no-deps <服务名>`。共享包有变更时构建并打包所有受影响的服务。修改宿主身份配置后重新创建后端容器。

开发部署采用直接更新。备份按单独授权执行。 `node deploy/ops/backup-postgres.mjs` 导出平台数据库。完整恢复需要同时保留与数据库配套的附件、归档、配置和密钥。 [备份与回退](../docs/07、部署运维/03、升级回滚与数据恢复.md)

## 5. 状态与验收

沿用部署时的项目名、环境文件和覆盖文件，将启动子命令换成 `ps`、`logs --tail 80 agent-server` 或 `stop`。

默认端口的 `assistant-agents` 集成部署可执行 `node deploy/ops/check-deployment-health.mjs`，检查容器、HTTP 端点和匿名访问拒绝。涉及宿主身份或 MCP 的变更，另用实际账号验证登录、本人票证与只读工具调用。 [故障排查](../docs/07、部署运维/02、故障排查.md)

配置 `.data/integrations/runner-compose.env` 后，Windows 的 `deploy/ops/manage-compose-services.ps1` 使用同一 Compose 文件管理 Runner。可用 `-Service runner` 查询或操作该服务，日志由 Compose 提供。首次迁移旧 Windows 计划任务见[线上集成制品投放手册](../docs/07、部署运维/04、线上集成制品投放手册.md#从旧-windows-runner-迁移)。

Docker Desktop 的 **Files** 页中，工具和扩展看 `integration-runner`，模型供应商看 `agent-server`。通过相应容器的 **Bind mounts** 找宿主机投放目录。[Docker Desktop 查目录步骤](../docs/07、部署运维/04、线上集成制品投放手册.md#在-docker-desktop-查看制品目录)

## 6. Compose 配置

从仓库根目录运行。以下命令启动 PostgreSQL、后端、Web 与 Embed，并启用平台账号登录。

```text
docker compose --project-directory deploy --env-file deploy/.env.local -f deploy/compose/docker-compose.postgres.yml -f deploy/compose/docker-compose.yml -f deploy/compose/docker-compose.accounts.yml up -d --build --wait
```

| 需要的能力 | 在 `up` 前追加的参数 |
| --- | --- |
| 业务集成网络与端口 | `--project-name assistant-agents -f deploy/compose/docker-compose.integration.yml`。首次先创建外部网络 `assistant-integration`，Compose 需支持 `!override`。 |
| 业务宿主登录 | `-f deploy/host-identity/compose.yml` |
| OCR 文档解析 | `-f deploy/compose/docker-compose.ocr.yml`。在私有环境文件设置至少 32 个可见 ASCII 字符的共享 `DOCUMENT_PARSER_TOKEN`。 |
| 可安装工具与扩展 | `--env-file <Runner 私有配置文件> -f deploy/compose/docker-compose.runner.yml`。设置制品与状态宿主机目录、发布者信任及服务凭据。 [配置与投放](../docs/07、部署运维/04、线上集成制品投放手册.md#3-查工具与扩展制品目录) |
| Silo 附件存储 | `--env-file deploy/.env.silo.local -f deploy/compose/docker-compose.silo.yml`。Windows 可用 `./deploy/ops/initialize-silo-storage.ps1` 初始化附件桶和应用账号。 |

现有 `assistant-agents` 部署的更新需沿用账号、OCR、Silo 和宿主身份覆盖，以及原有环境文件顺序。

普通附件和 OCR 分别读取 [attachments.json](config/attachments.json) 与 [attachments.ocr.json](config/attachments.ocr.json)。使用独立 S3 存储时，在后端环境配置 `ATTACHMENTS_S3_ENDPOINT`、`ATTACHMENTS_S3_BUCKET`、`ATTACHMENTS_S3_ACCESS_KEY` 和 `ATTACHMENTS_S3_SECRET_KEY`。 [附件与解析设计](../docs/04、详细设计/01、模块设计/09、附件与文档解析/02、功能设计.md)

运行追踪正文使用 `RUN_TRACE_ENCRYPTION_KEY`，多版本密钥使用 `RUN_TRACE_KEYRING_FILE`。继续保留已有记录所需的密钥版本。 [追踪密钥配置](trace-keys/README.md) · [追踪与审计设计](../docs/04、详细设计/01、模块设计/12、运行追踪与审计/02、功能设计.md)
