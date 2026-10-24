# 独立 MCP 部署

本文件只说明 MCP 自身的部署与更新。业务系统和平台各自使用所属仓库的 deploy/README.md。

Compose 分组 assistant-mcp，只运行 product-a-mcp。源码、业务 YAML 和认证语义完全属于 MCP 仓。

用户在本仓根目录执行 pnpm install、pnpm typecheck、pnpm test、pnpm pack:product-a，
生成 deploy/out/product-a-mcp（含四个微服务 YAML 和 22 个工具批准的 approvals.json）。运行包仅发布 dist、config 和 README，不发布测试、示例或旧 Mock 源码。
YAML 内容变更需重新审核 scripts/product-a-approvals.mjs 的固定内容摘要；不对任意发现结果自动批准。

首次构建命令（每一步成功后再继续）：

```powershell
cd D:\Git\Deep-Agents-AI-Assistant-MCP
pnpm install
pnpm typecheck
pnpm test
pnpm pack:product-a
cd deploy
```

需要 Node22+、项目声明的 pnpm 和 Docker Desktop Linux containers。所有 pnpm 命令由用户本人执行。
启动前先让 Product A 网关可用，并在平台仓执行 deploy/initialize-local.ps1 生成发现密钥所在的 .env.local；
MCP 只使用其中的 MCP_DELEGATION_SECRET，不要求平台容器已经运行。
共享网络 assistant-integration 由业务部署或平台启动器创建，已经存在时不重复创建。

```powershell
docker compose --env-file ../../Deep-Agents-AI-Assistant/deploy/.env.local -f docker-compose.yml up -d --build --wait
```

以上命令在本 deploy 目录执行；也可使用平台 deploy/local-compose.ps1 start -Group mcp。
需要 Product A 网关与共享 assistant-integration 网络已启动。
MCP_DELEGATION_SECRET 仅用于平台启动时的发现凭证；业务 Tool 使用当前业务用户 JWT，调用原网关 /api/auth-center/me 恢复主体。
签名发现凭证不得执行查询；原四个 Mock Tool 和实现已移除，缺少可信业务身份时查询失败关闭。

保留原七个查询：list_data_sources、get_data_source、list_metadata_tasks、get_metadata_task、get_workbench_overview、list_devices、list_device_collection_tasks。
接口使用原系统 ApiResponse.success 校验；列表包装为 items；配置中的递归字段白名单投影会移除连接地址、用户名和任务 configJson。
不返回数据库密码，不生成 Evidence。新增 12 个经用户审批的写工具，以及设备详情、采集任务详情和遥测概览；全部 22 个工具见 product-a-mcp/docs/yaml-tools.md。
真实数据库由 Product A 页面创建和管理，MCP 不插入查询假数据。

生产默认 HTTPS；本地开发配置仅允许批准的 product-a-gateway:8080 固定目标 HTTP。
真实业务 JWT 只在请求认证上下文和网络调用中出现，不进入 Tool 输入、结果或日志。
平台重启需重新从浏览器 Cookie 建立登录身份；不持久化用户业务凭证。

## 后续更新 MCP 实现

```powershell
cd D:\Git\Deep-Agents-AI-Assistant-MCP
pnpm typecheck
pnpm test
pnpm pack:product-a
cd D:\Git\Deep-Agents-AI-Assistant
./deploy/local-compose.ps1 start -Group mcp
./deploy/local-compose.ps1 logs -Group mcp
```

依赖有变化先执行 pnpm install。源码或构建产物修改不会自动更新已运行容器，必须重新打包和重建。

## 新增接口或修改 YAML/Schema

1. 修改 product-a-mcp/config/tools/ 下对应微服务的 YAML，核对真实接口与输出字段。
2. 审核后更新 scripts/product-a-approvals.mjs 的 YAML 内容摘要；增删 Tool 时同步固定名称清单。
3. 执行上述 MCP 检查、测试与打包命令。
4. 在平台仓执行 pnpm pack:local，刷新 MCP 批准配置。
5. 在平台仓依次执行 local-compose.ps1 start -Group mcp 和 start -Group agents。

当前审核脚本固定批准四个微服务 YAML 的文件清单和内容摘要，新增文件或修改内容不会自动获批。
仅改实现且 Tool/Schema 不变时通常只需更新 MCP；契约变化必须同步平台快照。
“YAML changed” 或“Schema 漂移”应核对差异后重新审核，不通过关闭检查处理。

## 状态、日志和停止

以下命令在本 deploy 目录执行：

```powershell
docker compose --env-file ../../Deep-Agents-AI-Assistant/deploy/.env.local -f docker-compose.yml ps
docker compose --env-file ../../Deep-Agents-AI-Assistant/deploy/.env.local -f docker-compose.yml logs --tail 100 product-a-mcp
docker compose --env-file ../../Deep-Agents-AI-Assistant/deploy/.env.local -f docker-compose.yml stop
```

MCP 不保存业务数据，也不发布宿主端口；其运行包可重新打包生成。
遇到 yaml 内部模块缺失，先执行用户侧 pnpm install 并保留实际错误；不能将配置语法检查代替真实运行验收。
当前镜像使用 local 标签，回退前需保留旧镜像或源码版本；Tool/Schema 回退时还要同步平台批准产物。

## CRUD 部署补充

MCP 已增加 `write-receipts` 命名卷，路径 `/var/lib/product-a-mcp/receipts`；更新请保留此卷，不执行 `down -v`。pending 回执代表尚未确定结果，先核对原业务记录，禁止自动重放。单实例目录最多 10000 个条目，需人工备份、核对和归档。平台和 MCP 必须一起更新风险协议与批准产物，旧平台不能加载新写工具。每次写入都会先显示审批卡片。

可执行 `node scripts/verify-product-a-crud.mjs` 验证真实 MCP HTTP、四类 CRUD、部分更新、回执重放和查询；脚本仅清理自身创建的记录。浏览器审批需另行验收。
