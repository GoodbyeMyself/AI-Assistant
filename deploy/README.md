# MCP 独立部署与更新

当前开发阶段按用户 2026-11-03 指定直接部署，不自动备份数据库/SQLite、数据卷、配置、密钥、发行包或旧镜像，也不把备份作为前置条件；已有备份不删除。主仓、Demo、MCP 均采用此规则，继续检查配置/密钥一致性及健康状态。

本目录只部署 `assistant-mcp` 分组中的 `product-a`。业务系统和智能体平台独立部署，
不通过平台脚本启动 MCP，不读取平台仓库、环境文件或构建产物。
Tool、Schema、逐微服务 YAML、业务鉴权和 API 映射均留在 MCP 仓。

2026-11-05 目录迁移：源码为 `mcp/product-a`，Compose 服务为 `product-a`，发行目录为 `deploy/out/product-a`。首次迁移先停止旧 `assistant-mcp-product-a-mcp-1`，再启动新服务，禁止两个容器同时写同一卷。`write-receipts` 卷名及卷内布局不变，挂载点改为 `/var/lib/product-a`，原审计索引密钥保留。旧 DNS 名保留为兼容别名；页面连接配置通过主仓通用停服维护脚本迁移，详见主仓 `docs/operations/rename-mcp-connection.md`。当前未部署。

## 1. 构建

需要 Node 22+、项目声明的 pnpm 和 Docker Desktop Linux containers。
所有 pnpm 命令由用户执行，每步成功后再继续：

```powershell
cd D:\Git\Deep-Agents-AI-Assistant-MCP
pnpm install
pnpm typecheck
pnpm test
pnpm pack:product-a
```

生成 `deploy/out/product-a`，包含运行代码、四个业务微服务目录下的 22 个接口 YAML 和 22 个 Tool 的 `approvals.json`。
不发布测试、旧 Mock 或示例源码；YAML 内容变化需审核固定内容摘要，不自动批准发现结果。

## 2. 独立配置与启动

在本仓 deploy 目录创建自己的环境文件，仅首次创建时复制模板：

```powershell
cd D:\Git\Deep-Agents-AI-Assistant-MCP\deploy
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
```

发现、工具调用和审计使用正常业务 Bearer，不需要与平台同步额外签名密钥。客户端在平台 MCP 连接中配置地址和真实访问凭证；审计另外要求该业务账号具备管理员权限。

`PRODUCT_A_AUDIT_REFERENCE_SECRET` 仅保护 MCP 本地审计匿名索引，新装留空会持久生成。旧部署升级保留原 `MCP_DELEGATION_SECRET` 的值作为本地索引秘密，Compose 支持该兼容映射；不再将它分发给客户端。禁止重新生成已有索引秘密或删除回执/审计卷。

本地网络 `assistant-integration` 可独立创建；已存在时跳过：

```powershell
docker network inspect assistant-integration *> $null
if ($LASTEXITCODE -ne 0) { docker network create assistant-integration }
docker compose --env-file .env.local -f docker-compose.yml up -d --build --wait
```

不需要平台容器在线。MCP 运行时访问业务网关 `product-a-gateway:8080`，业务调用时网关和身份接口必须可用。
当前本地 Compose 仅在容器网络提供 MCP，不发布宿主端口。
生产网络应按部署要求提供 HTTPS；本地固定私网 HTTP 是显式演示例外。

业务调用使用当前用户 JWT，经原网关 `/api/auth-center/me` 恢复主体并执行最终授权。
旧平台签名发现凭证不再接受；发现和工具调用都必须通过正常业务认证，缺少可信业务身份时失败关闭。
业务字段通过白名单裁剪，密码、设备密钥和内部配置不返回模型。MCP 不插入测试假数据。

## 3. 更新与平台接入

更新实现时在本仓执行类型检查、测试、打包，再执行本目录 Compose 更新命令。
依赖未变时省略安装。平台无需同步构建或重启。

新增接口或修改 YAML：

1. 修改 `mcp/product-a/tools/` 对应微服务目录下的接口文件，核对真实 API、参数和输出投影。
2. 审核后更新 `scripts/product-a-approvals.mjs` 的固定 YAML 摘要；增删工具同步名称清单。
3. 执行本仓检查、测试、打包和 MCP 镜像更新。
4. 平台管理员打开 MCP 管理页，测试对应连接，核对本仓发布的 `approvals.json`、工具风险和 Schema，再选择需要的工具并批准。

平台连接以自身数据库为唯一来源，提供新增、编辑、测试、工具审批、启停与移除操作；
`deploy/mcp/servers.json` 仅用于首次迁移，不能用本仓产物覆盖后期待它更新页面配置。
本仓 `approvals.json` 是审核输入，平台不自动复制或自动批准，也不需要重新执行 pack:local。
Schema 漂移必须审核，不能关闭检查。仅实现变化且契约不变时，通常只更新 MCP 即可。
平台新 Run 按当前获批配置连接；离线时平台仍可启动。旧审批在配置变化后应重新发起。

查询按原权限执行；新增、编辑、删除在平台触发 AG-UI 二次确认，MCP 校验原有签名证明并去重。
首次接入写能力需双方支持既有风险协议；日常实现更新不意味着两仓必须一起发布。

## 4. 状态、日志与停止

以下命令均在本仓 deploy 目录执行：

```powershell
docker compose --env-file .env.local -f docker-compose.yml ps
docker compose --env-file .env.local -f docker-compose.yml logs --tail 100 product-a
docker compose --env-file .env.local -f docker-compose.yml stop
```

`write-receipts` 命名卷保存写入回执，路径 `/var/lib/product-a/receipts`。
同一卷的 `/var/lib/product-a/protection-audit` 保存脱敏处理审计；新事件写入 SQLite，旧 JSON 文件不迁移。开发阶段不备份，普通更新保留命名卷；已有备份不动。生产模式缺少可写的审计目录或数据库时拒绝业务调用。部署管理员可执行 `docker compose --env-file .env.local -f docker-compose.yml exec product-a node dist/protection-audit-query.js --limit 50` 查询新记录，增加 `--storage legacy` 可单独查询旧记录；此操作要求容器访问权限。日志保留和归档由部署方负责。
普通更新和停止保留此卷，不执行 `down -v`。pending 代表结果未确定，需核对业务记录，禁止自动重放。
单实例最多 10000 条回执，按部署制度备份、核对与归档。

回退保留原镜像/源码、环境文件、回执卷及匹配的工具批准。配置变化需同步客户端批准，不删除历史审计。
`node scripts/verify-product-a-crud.mjs` 会创建和清理自己的测试数据，仅在明确授权的测试环境使用；
平台离线/恢复验证只需只读请求，不运行 CRUD 脚本、不重试历史失败写入。
# 2026-11-04 正常认证更新（待验证/未部署）

Product A 不再要求客户端共享发现、写确认或审计签名密钥。正常业务 Bearer 通过原网关校验；审计额外检查业务管理员角色。新的 PRODUCT_A_AUDIT_REFERENCE_SECRET 仅 MCP 本地使用，新部署留空时自动写入审计持久卷；升级务必保留原 MCP_DELEGATION_SECRET 的值作为该本地秘密，Compose 暂保留旧环境变量兼容映射，以保持历史匿名索引可读。不能轮换或删除已有索引秘密。两仓验证后协调部署，旧签名发现 Token 改为正常业务凭证。按开发约定不备份，现有运行服务本轮未更新。
