# 同一 MCP 的目录、主机名与连接标识迁移

本流程只用于管理员确认的同一服务改名，不用于将已有授权复制给另一个 MCP。开发阶段不备份；保留已有卷、历史审计、会话和镜像。应用迁移前由用户完成构建、测试和打包。

## 当前目录调整

MCP 仓使用 `mcp/product-a`，包名继续为 `@business-mcp/product-a`，后续项目放在 `mcp/<系统名>`。Docker Compose 项目仍是 `assistant-mcp`，服务改成 `product-a`，地址改成 `http://product-a:3101/mcp`。`write-receipts` 卷名不变，卷内的 `receipts` 与 `protection-audit` 目录不变，仅容器挂载点改成 `/var/lib/product-a`。保留旧 DNS 别名用于兼容尚未迁移的引用。

## 部署维护顺序

1. 构建新 MCP 镜像，但不要让新旧容器同时挂载同一审计卷运行。停止旧 `assistant-mcp-product-a-mcp-1`，启动新 `product-a`，验证健康和真实认证，保留原审计索引密钥。旧容器确认已停止后可移除，不移除卷或镜像。
2. 停止平台全部 Server 实例。连接维护脚本还会申请后端独占的数据库锁，后端未停时拒绝迁移。
3. 将维护脚本送入使用新 Server 发行包的临时容器，挂载原配置、提供原 `DATABASE_URL` 与 `MODEL_ENCRYPTION_KEY`，使用内部数据库网络；不要把密钥写到命令行或日志。脚本不会调用 pnpm。
4. 在 Server 包根目录预览，`--runtime` 指向含 `package.json`、`dist` 与 `node_modules` 的 Server 包：

   ```text
   node /maintenance/rename-mcp-connection.mjs --runtime /opt/assistant/server --from product-a-mcp --to product-a --hostname product-a
   ```

   默认执行完整事务后回滚，只输出标识、地址和迁移计数。核对同一服务、Tool/Skill 摘要与真实鉴权后，使用相同参数追加 `--apply --server-stopped --same-server` 应用。
5. 同步部署文件中的非敏感引用：初始 `servers.json` 的 `serverId`、`name`、`endpoint`、`allowedHosts`，平台账号配置中显式 `mcpAccounts[].serverId`，以及显式配置的 `MCP_AUDIT_SERVER_ID`。不更改业务网关地址、主体、角色、租户或密钥。环境变量覆盖的认证配置需单独审查；脚本遇到覆盖或共用认证配置时拒绝处理。
6. 启动 Server，核对管理页面显示 `product-a`、发现工具和 Skill、审批摘要、普通用户真实调用及脱敏审计读取。需要新开请求；旧 Run 的绑定固定记录会失效，历史 Run/会话/审计不改写。

## 迁移边界

脚本只替换主机名，保留协议、端口、路径和认证类型；已有工具与 Skill 批准保持原摘要，不批准新增内容。共享票证与用户票证使用原平台主密钥重新绑定加密作用域，不回显。只迁移匹配旧目标的账号授权指纹，过期时间与状态不延长，漂移授权不恢复。已漂移的 Provider 只迁移标识，保留失配目标指纹，仍不可用，不替换为新目标指纹。目标已存在、凭证无法解密、认证配置不匹配或事务中任一步失败均回滚。

主仓不引用 MCP 仓的源码或包；此工具是通用平台维护工具，不包含 Product A 业务语义。
