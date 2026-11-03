# 宿主到独立 Web 登录交接部署记录 · 2026-11-03

## 发行与当前环境

- 用户确认 lint、typecheck、test:platform-accounts、test:identity-http、test:mcp-1、test:transport、test:ag-ui-host-action、build 全部通过，并本人完成 pack:local。发行包 packedAt=2026-11-03T01:27:21.123Z（北京时间 09:27:21）；部署期间 Codex 未执行任何 pnpm 或间接触发 pnpm 的脚本。
- 当前 Windows/Docker 实例实际未启用平台账号：旧容器没有账号配置挂载，私有初始化文件和数据库账号表均不存在。历史 11 月 2 日记录不能替代本机事实。本次按用户明确授权初始化 admin，仅经子进程 stdin 交给已有 scrypt 脚本，不把密码放到 argv、输出、文档或明文配置中；只持久保存加盐哈希。
- 新增 scripts/init-platform-accounts.ps1，供 Windows 用户以后通过隐藏输入执行同一初始化脚本，拒绝覆盖已有配置；本次实际使用 stdin 初始化，不通过交互脚本保存密码。该辅助脚本不属于镜像发行物，不改变已通过门禁的平台源码。

## 一致性备份与更新

- 更新前核对 Compose 解析配置与运行容器的 MODEL_ENCRYPTION_KEY、RUN_TRACE_ENCRYPTION_KEY、DATABASE_URL、MCP_DELEGATION_SECRET、MCP_AUDIT_SHARED_SECRET，全部一致；仅输出布尔比较，不输出值。
- 构建完成后停止 Agent Server 写入；当时 queued/running Run 为 0。私有备份 deploy/backups/before-host-handoff-20261103-093400 的 ACL 仅允许当前部署用户和 SYSTEM，包含数据库 custom dump、附件和归档卷、环境/身份/MCP/账号配置及匹配密钥。dump 1,948,586 字节、pg_restore 目录可读（129 行）；私有卷归档 517 字节、tar 目录可读（5 行）。未创建旧镜像备份标签或删除数据卷。
- 使用项目 assistant-agents，按 postgres/base/local/accounts 四份 Compose 顺序，以已有 .env.local 和根 .env 的原优先级，build 后以 up --no-build --no-deps --wait 仅更新 agent-server、assistant-web、assistant-embed。三个应用启动/健康等待成功；PostgreSQL、Product A 和 MCP 未重启或更新。
- 当前容器 Compose 标签已包含 docker-compose.accounts.yml，账号配置只读挂载，accounts 与 hostHandoff 均实际启用。后续更新须继续追加账号覆盖文件；当前 local-compose.ps1 不会自动追加，不能直接使用其 start 更新账号模式。

## 实际验证

- node deploy/verify-local.mjs 通过：平台四服务、Web/Embed 页面、OpenAPI、匿名会话拒绝正常。
- 后端交接模块 SHA-256 与本次发行包一致。在线 Web/Embed 的 index.html 与包内容一致，所引用入口 JS/CSS 加 Loader 共 6 个资源哈希一致。
- 真实 admin 登录成功，Cookie 包含 HttpOnly/SameSite=Strict，读取平台 session 为管理员，本人宿主关联为空，账号列表不返回 password/scrypt 字段；退出后同一 Cookie 请求 session 返回 401。验证会话均已退出。
- 五个匿名直接/代理请求返回 401，包括 Web 会话/宿主关联/MCP 绑定、后端会话、Product A /assistant-api/api/v1/embed/web-tickets。宿主现有代理是路径前缀转发，覆盖新交接端点，无需改业务网关。缺少 Origin/CSRF 的登录返回 403；批准 Origin 下无效交接码返回 401/INVALID_HANDOFF。
- 原有数据数量保持：sessions=55、runs=60、model_configuration=1、mcp_configuration=1、token_usage=102、attachments=1。新增 platform_accounts=1、platform_host_identities=0。未调用模型、业务工具、MCP 绑定探测或重放历史写入。
- 验证脚本首次遇到 Node REPL 跨上下文空数组严格比较差异，finally 已退出该次真实登录；改为检查数量后重新执行，完整 HTTP/资源检查通过。这不是平台服务失败。

## 仍待验收

- 当前 product-a-mcp 为 unbound/canBind=false；未自动保存业务认证提供方配置或授权。管理员须先审核保存该连接的真实业务身份设置，再本人显式绑定。
- 真实浏览器首次关联、再次无密码进入、当前账号冲突、解除/停用、弹窗阻止、过期平台 Cookie，以及真实宿主身份端到端交接仍待用户执行。匿名宿主代理 401 不等于真实宿主认证成功。
- 所有自动化门禁按用户反馈归档；未收到详细日志/跳过信息，不能单独认定 PostgreSQL 专项实际执行。未完成多 MCP 真实授权或嵌入/Web 主体统一；本次部署不代表全部产品目标完成。
